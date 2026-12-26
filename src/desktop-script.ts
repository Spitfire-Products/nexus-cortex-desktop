// desktop-script.ts — the pure parts of desktop 0.3: the native-shortcut catalog, macOS key-equivalent encoding (NSUserKeyEquivalents), and the
// desktop SCRIPT language (operator 2026-11-07: "a scripting language like bash to control a computer by chaining rapid shortcut edits/executes").
// Fastest-path order the tool teaches: native hotkey → menu by name → created app shortcut → script/macro → clicks.
// Everything here is side-effect free and unit-tested on Linux; the macOS calls live in desktop.ts.

import { own } from './own.js';

/** Standard shortcuts by intent. mac = macOS (Big Sur+), win = a Windows guest/desktop (used inside the Parallels VM). Notes say when a
 *  context is required. Function keys on a Mac laptop may need fn (System Preferences → Keyboard → "Use F1, F2 … as standard keys"). */
export const HOTKEYS: Record<string, { mac?: string; win?: string; note?: string }> = {
  // launch / switch
  spotlight: { mac: 'cmd+space', note: 'type an app/file name + Return to open it — usually faster than any Dock/Finder navigation' },
  app_switcher: { mac: 'cmd+Tab', win: 'alt+Tab' },
  next_window_same_app: { mac: 'cmd+`' },
  hide_app: { mac: 'cmd+h' }, hide_others: { mac: 'cmd+alt+h' },
  minimize: { mac: 'cmd+m', win: 'win+Down' },
  close_window: { mac: 'cmd+w', win: 'ctrl+w', note: 'win: closes a document/tab; alt+F4 closes the window' },
  close_app_window: { win: 'alt+F4' },
  quit_app: { mac: 'cmd+q', win: 'alt+F4' },
  force_quit_dialog: { mac: 'cmd+alt+Escape', win: 'ctrl+shift+Escape' },
  run_dialog: { win: 'win+r', note: 'type a program/path + Return' },
  start_menu: { win: 'win' },
  // documents / editing
  new: { mac: 'cmd+n', win: 'ctrl+n' }, open: { mac: 'cmd+o', win: 'ctrl+o' }, save: { mac: 'cmd+s', win: 'ctrl+s' },
  save_as: { mac: 'cmd+shift+s', win: 'F12', note: 'win: F12 in Office-style apps; otherwise use the File menu (alt+f)' },
  print: { mac: 'cmd+p', win: 'ctrl+p' }, undo: { mac: 'cmd+z', win: 'ctrl+z' }, redo: { mac: 'cmd+shift+z', win: 'ctrl+y' },
  cut: { mac: 'cmd+x', win: 'ctrl+x' }, copy: { mac: 'cmd+c', win: 'ctrl+c' }, paste: { mac: 'cmd+v', win: 'ctrl+v' },
  select_all: { mac: 'cmd+a', win: 'ctrl+a' }, find: { mac: 'cmd+f', win: 'ctrl+f' }, find_next: { mac: 'cmd+g', win: 'F3' },
  preferences: { mac: 'cmd+,' },
  // the universal menu invoker: Help → search box finds ANY menu item by name; Return runs it
  help_search: { mac: 'cmd+shift+/', note: 'then type part of a menu item\'s name + Return: runs that item in the front app' },
  menu_bar: { mac: 'ctrl+F2', win: 'alt', note: 'keyboard into the menu bar; win: then the underlined letters (alt+f = File)' },
  file_menu: { win: 'alt+f' }, edit_menu: { win: 'alt+e' }, view_menu: { win: 'alt+v' },
  dock: { mac: 'ctrl+F3' },
  // Finder + every Open/Save dialog
  go_to_folder: { mac: 'cmd+shift+g', note: 'in Finder AND in any Open/Save dialog: type a path + Return — skips all folder clicking. File-picker flow: cmd+shift+g, type the path, Return, then the panel\'s Open/Upload button and a browser confirm sheet may each need one click (Return did not confirm). A native open panel shows the last-used folder\'s file names in screenshots (can be personal files)' },
  dialog_path: { win: 'alt+d', note: 'win Open/Save dialogs and Explorer: focus the address/path box; or type a full path into File name' },
  show_hidden_files: { mac: 'cmd+shift+.' },
  finder_home: { mac: 'cmd+shift+h' }, finder_desktop: { mac: 'cmd+shift+d' }, finder_apps: { mac: 'cmd+shift+a' },
  finder_downloads: { mac: 'cmd+alt+l' }, explorer: { win: 'win+e' },
  dont_save: { mac: 'cmd+d', note: 'in a "Save changes?" sheet' },
  // windows / spaces
  full_screen: { mac: 'ctrl+cmd+f', win: 'F11' }, mission_control: { mac: 'ctrl+Up' }, app_windows: { mac: 'ctrl+Down' },
  space_left: { mac: 'ctrl+Left' }, space_right: { mac: 'ctrl+Right' }, show_desktop: { mac: 'F11', win: 'win+d' },
  lock_screen: { mac: 'ctrl+cmd+q', win: 'win+l' },
  // tabs / browsers
  new_tab: { mac: 'cmd+t', win: 'ctrl+t' }, next_tab: { mac: 'ctrl+Tab', win: 'ctrl+Tab' }, prev_tab: { mac: 'ctrl+shift+Tab', win: 'ctrl+shift+Tab' },
  reopen_tab: { mac: 'cmd+shift+t', win: 'ctrl+shift+t' }, address_bar: { mac: 'cmd+l', win: 'ctrl+l' },
  // text navigation
  line_start: { mac: 'cmd+Left', win: 'Home' }, line_end: { mac: 'cmd+Right', win: 'End' },
  doc_start: { mac: 'cmd+Up', win: 'ctrl+Home' }, doc_end: { mac: 'cmd+Down', win: 'ctrl+End' },
  delete_word: { mac: 'alt+BackSpace', win: 'ctrl+BackSpace' },
  // capture
  screenshot_full: { mac: 'cmd+shift+3', win: 'PrintScreen' }, screenshot_area: { mac: 'cmd+shift+4', win: 'win+shift+s' },
  emoji: { mac: 'ctrl+cmd+space', win: 'win+.' },
};
export type HotkeyPlatform = 'mac' | 'win';
export function hotkeyFor(name: string, platform: HotkeyPlatform): string {
  const h = own(HOTKEYS, name);
  if (!h) throw new Error(`unknown hotkey "${name}" — list them with {action:"hotkey", list:true}`);
  const k = h[platform];
  if (!k) throw new Error(`hotkey "${name}" has no ${platform === 'mac' ? 'macOS' : 'Windows'} binding${h.note ? ` (${h.note})` : ''}`);
  return k;
}
export function hotkeyCatalog(platform: HotkeyPlatform): string {
  return Object.entries(HOTKEYS).filter(([, h]) => h[platform]).map(([n, h]) => `${n}\t${h[platform]}${h.note ? `\t— ${h.note}` : ''}`).join('\n');
}

/** "cmd+opt+e" → "@~e" (the NSUserKeyEquivalents / App Shortcuts encoding: @ cmd, ~ option, ^ control, $ shift). */
const FKEY = (n: number) => String.fromCharCode(0xf704 + n - 1);
const NAMED_EQUIV: Record<string, string> = { up: '', down: '', left: '', right: '', home: '', end: '',
  pageup: '', page_up: '', pagedown: '', page_down: '', return: '\r', enter: '\r', tab: '\t', escape: '\u001b', esc: '\u001b',
  delete: '\u0008', backspace: '\u0008', space: ' ' };
export function comboToKeyEquivalent(combo: string): string {
  const parts = combo.trim().split('+').map(s => s.trim()).filter(Boolean);
  const key = parts.pop() ?? '';
  const mods = parts.map(m => m.toLowerCase());
  const known = { cmd: '@', command: '@', super: '@', opt: '~', option: '~', alt: '~', ctrl: '^', control: '^', shift: '$' } as Record<string, string>;
  let out = '';
  for (const m of ['cmd', 'command', 'super', 'opt', 'option', 'alt', 'ctrl', 'control', 'shift']) if (mods.includes(m) && !out.includes(known[m])) out += known[m];
  for (const m of mods) if (!Object.hasOwn(known, m)) throw new Error(`unknown modifier "${m}" (use cmd, opt/alt, ctrl, shift)`);
  if (!out.includes('@') && !out.includes('^')) throw new Error('an app shortcut needs cmd or ctrl (macOS ignores bare-key menu equivalents)');
  const f = /^f(\d{1,2})$/i.exec(key);
  if (f && +f[1] >= 1 && +f[1] <= 20) return out + FKEY(+f[1]);
  const named = own(NAMED_EQUIV, key.toLowerCase());
  if (named) return out + named;
  if ([...key].length !== 1) throw new Error(`key "${key}" — use one character, F1–F20, or Up/Down/Left/Right/Home/End/PageUp/PageDown/Return/Tab/Escape/Delete/Space`);
  return out + key.toLowerCase();
}
/** A menu path for NSUserKeyEquivalents: a plain title, or "\u001bFile\u001bExport\u001bHistory" to pin a submenu item (same title in two menus). */
export function keyEquivalentTitle(item: string | string[]): string {
  return Array.isArray(item) ? (item.length === 1 ? item[0] : item.map(s => `\u001b${s}`).join('')) : item;
}
/** Parse `defaults read <bundle> NSUserKeyEquivalents` (old-style plist dict) → {title: equivalent}. */
export function parseKeyEquivalents(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  const unq = (s: string) => s.replace(/^"|"$/g, '').replace(/\\"/g, '"').replace(/\\\\/g, '\\').replace(/\\U([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\033/g, '\u001b');
  for (const m of text.matchAll(/^\s*("(?:[^"\\]|\\.)*"|[^\s=]+)\s*=\s*("(?:[^"\\]|\\.)*"|[^;\s]+);/gm)) out[unq(m[1])] = unq(m[2]);
  return out;
}

// ── the desktop script language ─────────────────────────────────────────────────────────────────────────────────────────────
// One command per line; '#' comments; ${name} variables (from vars or `set`). Runs as ONE tool call — no model round trip between steps.
//   hotkey NAME [platform=win]        native shortcut by intent (hotkey list:true shows the catalog)
//   key COMBO [COMBO …]               e.g. key cmd+shift+g        key Tab Tab Return
//   type [--] TEXT | paste [--] TEXT  rest of the line ('-- ' first = literal, for text starting with '-'); ("…" quotes allowed, \n \t escapes); paste = clipboard (VM-safe)
//   type [delay=MS] [paste] [enter] -- TEXT   options only BEFORE a '-- ' separator (delay = per-character pause for VMs / legacy apps; enter = press Return afterwards, as its own key event)
//   fill X,Y [commit=tab|enter|none] [delay=MS] [escape] [paste] [select=…] -- TEXT
//   click|dclick|tclick|rclick X,Y    move X,Y    drag X1,Y1 X2,Y2    scroll X,Y DIR [N]
//   menu File > Export > History [@App]          shortcut App | Menu Item | cmd+opt+e
//   launch APP    focus WINDOW    wait SECONDS    wait_window REGEX [TIMEOUT_S]    zoom X1,Y1,X2,Y2    screenshot
//   set NAME VALUE                    macro NAME [k=v …]     (calls a saved macro; depth ≤ 5)
// 0.14 (run is the normal way to act): sub-second waits, waits on what the tool can read without a model, ONE level of if / else, the element
// actions, a region shot, and a chosen final observation:
//   wait 250ms                        sub-second wait (a bare number stays SECONDS)
//   wait_change [region=X1,Y1,X2,Y2] [timeout=MS]    wait until the screen (or the region) differs from just before the last acting step
//   wait_until COND [timeout=MS]      poll COND (default timeout 10000 ms); fails the run at the step when it never holds
//   if COND / else / end              one level, no loops; COND as below
//   scan [app=…] [window=…] [role=…] [text=…] [interactive] [limit=N]    press REF | ROLE "LABEL"    set_value REF | ROLE "LABEL" -- TEXT
//   shot [region=X1,Y1,X2,Y2] [scale=0.5]            one image of the screen (or the region), scaled
//   return none | full | text | region X1,Y1,X2,Y2   the ONE observation the run returns (default: a full screenshot, as before)
//   COND := front REGEX | title REGEX | window REGEX | no_window REGEX | element [ROLE] "LABEL" | enabled [ROLE] "LABEL" | changed [region=X1,Y1,X2,Y2]
export type Region4 = [number, number, number, number];
export type Cond =
  | { kind: 'front' | 'title' | 'window' | 'no_window'; pattern: string }
  | { kind: 'element' | 'enabled'; role?: string; label: string }
  | { kind: 'changed'; region?: Region4 };
export type ReturnMode = 'none' | 'full' | 'text' | 'region';
export type ScriptStep =
  | { line: number; src: string; kind: 'action'; action: Record<string, unknown> }
  | { line: number; src: string; kind: 'set'; name: string; value: string }
  | { line: number; src: string; kind: 'macro'; name: string; vars: Record<string, string> }
  | { line: number; src: string; kind: 'wait_window'; pattern: string; timeoutS: number }
  | { line: number; src: string; kind: 'wait_change'; region?: Region4; timeoutMs: number }
  | { line: number; src: string; kind: 'wait_until'; cond: Cond; timeoutMs: number }
  | { line: number; src: string; kind: 'if'; cond: Cond }
  | { line: number; src: string; kind: 'else' }
  | { line: number; src: string; kind: 'end' }
  | { line: number; src: string; kind: 'return'; mode: ReturnMode; region?: Region4 };

const XY = (s: string | undefined, line: number): [number, number] => {
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(s ?? '');
  if (!m) throw new Error(`line ${line}: expected X,Y but got "${s ?? ''}"`);
  return [Number(m[1]), Number(m[2])];
};
export function unquote(s: string): string {
  const t = s.trim();
  if (t.length >= 2 && t.startsWith('"') && t.endsWith('"')) return t.slice(1, -1).replace(/\\(n|t|"|\\)/g, (_, c) => ({ n: '\n', t: '\t', '"': '"', '\\': '\\' } as any)[c]);
  return t;
}
export function substitute(s: string, vars: Record<string, string>, line: number): string {
  return s.replace(/\$\{([A-Za-z_][\w]*)\}/g, (_, n) => { if (!Object.hasOwn(vars, n)) throw new Error(`line ${line}: variable \${${n}} is not set`); return vars[n]; });
}

/** Quote-aware word split: foo "two words" k="a b" -> [foo, two words, k=a b] (a quoted value keeps its text, quotes dropped). */
export function tokens(s: string): string[] {
  const out: string[] = []; let cur = '', q = false, any = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '\\' && i + 1 < s.length) { cur += s[++i]; } else if (c === '"') q = false; else cur += c; continue; }
    if (c === '"') { q = true; any = true; continue; }
    if (/\s/.test(c)) { if (cur || any) out.push(cur); cur = ''; any = false; continue; }
    cur += c;
  }
  if (cur || any) out.push(cur);
  return out;
}
const REGION = (v: string | undefined, line: number): Region4 => {
  const n = String(v ?? '').split(',').map(Number);
  if (n.length !== 4 || !n.every(Number.isFinite) || n[2] <= n[0] || n[3] <= n[1]) throw new Error(`line ${line}: region=X1,Y1,X2,Y2 with X2 > X1 and Y2 > Y1 (got "${v ?? ''}")`);
  return n as Region4;
};
const optsOf = (words: string[]) => { const kv: Record<string, string> = {}, flags: string[] = []; for (const w of words) { const i = w.indexOf('='); if (i > 0) kv[w.slice(0, i)] = w.slice(i + 1); else flags.push(w); } return { kv, flags }; };
/** Parse a condition (the text after `if` / `wait_until`). */
export function parseCond(rest: string, line: number): Cond {
  const t = rest.trim(); const sp = t.search(/\s/); const kind = (sp < 0 ? t : t.slice(0, sp)).toLowerCase(); const arg = sp < 0 ? '' : t.slice(sp + 1).trim();
  switch (kind) {
    case 'front': case 'title': case 'window': case 'no_window': {
      if (!arg) throw new Error(`line ${line}: ${kind} needs a pattern (a case-insensitive regex)`);
      return { kind, pattern: arg };
    }
    case 'element': case 'enabled': {
      const w = tokens(arg); if (!w.length) throw new Error(`line ${line}: ${kind} ROLE "LABEL" (the role is optional)`);
      const quotedAll = /^"/.test(arg);
      if (w.length === 1) return { kind, label: w[0] };
      if (quotedAll) return { kind, label: w.join(' ') };
      return { kind, role: w[0], label: w.slice(1).join(' ') };
    }
    case 'changed': { const { kv } = optsOf(tokens(arg)); return { kind: 'changed', ...(kv.region ? { region: REGION(kv.region, line) } : {}) }; }
  }
  throw new Error(`line ${line}: unknown condition "${kind}" (front, title, window, no_window, element, enabled, changed)`);
}
/** native core: the application / window a label line says. They choose no window: the line is looked up in the script's window (the host stops it when app= names another application) */
export type Named = { app?: string; window?: string };
const namedOf = (kv: Record<string, string>): { named?: Named } => (kv.app || kv.window ? { named: { ...(kv.app ? { app: kv.app } : {}), ...(kv.window ? { window: kv.window } : {}) } } : {});
/** the words of a label line. native core: `{"label", app="…", window=…}` is the same line as `"label" app=… window=…` (without this the whole `{label,` was searched for as the label) */
const labelWords = (rest: string, line: number, what: string, core?: boolean): string[] => {
  if (!core || !/^\{\s*"/.test(rest)) return tokens(rest);
  const bad = () => new Error(`line ${line}: ${what} {"LABEL", app="…", window=…, role=…}: one quoted label first, then only these, and a closing brace`);
  const body = rest.trimEnd(); if (!body.endsWith('}')) throw bad();
  let plain = '', quoted = false;   // a comma outside quotes only separates
  for (let i = 1; i < body.length - 1; i++) {
    const c = body[i];
    if (quoted && c === '\\') { plain += c + (body[++i] ?? ''); continue; }
    if (c === '"') quoted = !quoted;
    plain += !quoted && c === ',' ? ' ' : c;
  }
  const [label, ...opts] = tokens(plain);
  if (quoted || !label || opts.some(w => !/^(app|window|role)=./.test(w))) throw bad();
  const role = opts.find(w => w.startsWith('role='))?.slice(5);
  return [...(role ? [role] : []), label, ...opts.filter(w => !w.startsWith('role='))];
};
const targetOf = (words: string[], line: number, what: string, core?: boolean): { ref?: string; role?: string; label?: string; named?: Named } => {
  const { kv } = optsOf(words); const rest = words.filter(w => !/^[a-z_]+=/.test(w));
  if (kv.ref) return { ref: kv.ref };
  if (rest.length === 1 && /^[egw]\d+$/.test(rest[0])) return { ref: rest[0] };
  if (rest.length === 1) return { label: rest[0], ...(core ? namedOf(kv) : {}) };
  if (rest.length >= 2) return { role: rest[0], label: rest.slice(1).join(' '), ...(core ? namedOf(kv) : {}) };
  throw new Error(`line ${line}: ${what} needs a ref (e12) or ROLE "LABEL"`);
};
/** Parse ONE already-substituted line into a step (null for blank/comment). */
export function parseLine(raw: string, line: number, opts: { /** native core backend: `click e3` and `insert e3 -- TEXT` are accepted */ core?: boolean } = {}): ScriptStep | null {
  const src = raw.replace(/^\s+|\s+$/g, '');
  if (!src || src.startsWith('#')) return null;
  const sp = src.indexOf(' ');
  const verb = (sp < 0 ? src : src.slice(0, sp)).toLowerCase();
  const rest = sp < 0 ? '' : src.slice(sp + 1).trim();
  const words = rest.split(/\s+/).filter(Boolean);
  const A = (action: Record<string, unknown>): ScriptStep => ({ line, src, kind: 'action', action });
  // native core: `left_click e3` is the same line as `click e3`
  if (opts.core && verb === 'left_click' && words.length === 1 && /^e\d+$/.test(words[0])) return A({ action: 'left_click', ref: words[0] });
  switch (verb) {
    case 'hotkey': {   // hotkey NAME [platform=win|mac]  (0.5.1: the option only parsed on the direct action)
      if (!words[0]) throw new Error(`line ${line}: hotkey needs a name`);
      const pl = words.slice(1).map(w => /^platform=(win|mac)$/i.exec(w)).find(Boolean);
      if (words.slice(1).some(w => !/^platform=(win|mac)$/i.test(w))) throw new Error(`line ${line}: hotkey options: platform=win|mac`);
      return A({ action: 'hotkey', name: words[0], ...(pl ? { platform: pl[1].toLowerCase() } : {}) });
    }
    case 'key': if (!rest) throw new Error(`line ${line}: key needs a combo`); return A({ action: 'key', text: rest });
    // 'type -- TEXT' / 'paste -- TEXT' = everything after '-- ' is literal (text that itself starts with '-' — 0.5.1 report)
    case 'type': {
      // 0.7.0: options before the -- separator (field: the TS macros wrote "type delay=25 -- PATH" and 0.6 typed "delay=25 -- " literally)
      const om = /^((?:(?:delay=\d+|paste|enter)\s+)+)-- (.*)$/s.exec(rest);
      if (om) { const o: any = { action: 'type', text: unquote(om[2]) };
        for (const opt of om[1].trim().split(/\s+/)) { if (opt === 'paste') o.type_via = 'paste'; else if (opt === 'enter') o.press_enter = true; else o.char_delay_ms = Math.min(500, Number(opt.slice(6))); }
        if (!o.text) throw new Error(`line ${line}: type needs text`); return A(o); }
      const tx = rest.startsWith('-- ') ? rest.slice(3) : rest; if (!tx) throw new Error(`line ${line}: type needs text`); return A({ action: 'type', text: unquote(tx) }); }
    case 'paste': { const tx = rest.startsWith('-- ') ? rest.slice(3) : rest; if (!tx) throw new Error(`line ${line}: paste needs text`); return A({ action: 'type', text: unquote(tx), type_via: 'paste' }); }
    case 'click': case 'dclick': case 'tclick': case 'rclick':
      return A({ action: ({ click: 'left_click', dclick: 'double_click', tclick: 'triple_click', rclick: 'right_click' } as any)[verb], ...(opts.core && words.length === 1 && /^e\d+$/.test(words[0]) ? { ref: words[0] } : { coordinate: XY(words[0], line) }) });
    case 'insert': {
      if (!opts.core) break;   // an unknown command everywhere else
      const sep = rest.indexOf(' -- '); if (sep < 0) throw new Error(`line ${line}: insert REF | ROLE "LABEL" -- TEXT`);
      const t = targetOf(labelWords(rest.slice(0, sep), line, 'insert', true), line, 'insert', true); return A({ action: 'set_value', ...t, text: unquote(rest.slice(sep + 4)), insert: true }); }
    case 'move': return A({ action: 'mouse_move', coordinate: XY(words[0], line) });
    case 'drag': return A({ action: 'left_click_drag', start_coordinate: XY(words[0], line), coordinate: XY(words[1], line) });
    case 'scroll': {
      const dir = (words[1] ?? 'down').toLowerCase(); if (!['up', 'down', 'left', 'right'].includes(dir)) throw new Error(`line ${line}: scroll direction up|down|left|right`);
      return A({ action: 'scroll', coordinate: XY(words[0], line), scroll_direction: dir, scroll_amount: words[2] ? Number(words[2]) : 3 });
    }
    case 'fill': {
      const sep = rest.indexOf(' -- '); const head = (sep < 0 ? rest : rest.slice(0, sep)).split(/\s+/).filter(Boolean);
      const text = sep < 0 ? '' : unquote(rest.slice(sep + 4));
      const a: Record<string, unknown> = { action: 'fill_field', coordinate: XY(head[0], line), text };
      for (const opt of head.slice(1)) {
        const [k, v] = opt.split('=');
        if (k === 'commit') a.commit_key = ({ tab: 'Tab', enter: 'Return', return: 'Return', none: 'none' } as any)[(v ?? '').toLowerCase()] ?? v;
        else if (k === 'delay') a.char_delay_ms = Number(v);
        else if (k === 'escape') a.escape_first = true;
        else if (k === 'paste') a.type_via = 'paste';
        else if (k === 'select') a.select = v;
        else throw new Error(`line ${line}: unknown fill option "${opt}" (commit=, delay=, escape, paste, select=)`);
      }
      if (sep < 0) throw new Error(`line ${line}: fill needs "-- TEXT" after the options`);
      return A(a);
    }
    case 'menu': {
      const at = /\s@(.+)$/.exec(rest); const p = (at ? rest.slice(0, at.index) : rest).split('>').map(s => s.trim()).filter(Boolean);
      if (p.length < 2) throw new Error(`line ${line}: menu needs a path like "File > Save As…"`);
      return A({ action: 'menu', path: p, ...(at ? { app: at[1].trim() } : {}) });
    }
    case 'shortcut': {
      const [app, item, keys] = rest.split('|').map(s => s.trim());
      if (!app || !item || !keys) throw new Error(`line ${line}: shortcut App | Menu Item (or File > Item) | cmd+opt+k`);
      return A({ action: 'shortcut', op: 'set', app, menu_item: item.includes('>') ? item.split('>').map(s => s.trim()) : item, keys });
    }
    case 'launch': return A({ action: 'launch', app: rest });
    case 'focus': { const [w, t] = rest.split(/\s*\|\s*/); return t ? A({ action: 'focus_window', app: w, title: t }) : A({ action: 'focus_window', window: rest }); }   // 0.13: `focus iTerm2 | build` = the window titled build inside iTerm2
    case 'wait': { const ms = /^(\d+(?:\.\d+)?)ms$/i.exec(words[0] ?? ''); return A({ action: 'wait', duration: ms ? Number(ms[1]) / 1000 : Number(words[0] ?? 1) }); }   // 0.14: `wait 250ms`; a bare number is SECONDS
    case 'wait_change': { const { kv } = optsOf(words); const tm = kv.timeout === undefined ? 5000 : Number(kv.timeout);
      if (!Number.isFinite(tm) || tm < 0) throw new Error(`line ${line}: wait_change timeout=MS`);
      for (const k of Object.keys(kv)) if (k !== 'region' && k !== 'timeout') throw new Error(`line ${line}: wait_change options: region=X1,Y1,X2,Y2 timeout=MS`);
      return { line, src, kind: 'wait_change', ...(kv.region ? { region: REGION(kv.region, line) } : {}), timeoutMs: tm }; }
    case 'wait_until': { const tmM = /\s+timeout=(\d+)\s*$/.exec(rest); const tm = tmM ? Number(tmM[1]) : 10000;
      return { line, src, kind: 'wait_until', cond: parseCond(tmM ? rest.slice(0, tmM.index) : rest, line), timeoutMs: tm }; }
    case 'if': return { line, src, kind: 'if', cond: parseCond(rest, line) };
    case 'else': if (rest) throw new Error(`line ${line}: else takes nothing after it`); return { line, src, kind: 'else' };
    case 'end': if (rest) throw new Error(`line ${line}: end takes nothing after it`); return { line, src, kind: 'end' };
    case 'return': { const w = tokens(rest); const mode = (w[0] ?? '').toLowerCase();
      if (!['none', 'full', 'text', 'region'].includes(mode)) throw new Error(`line ${line}: return none | full | text | region X1,Y1,X2,Y2`);
      if (mode === 'region') { const r = REGION(w[1], line); return { line, src, kind: 'return', mode: 'region', region: r }; }
      return { line, src, kind: 'return', mode: mode as ReturnMode }; }
    case 'shot': { const { kv, flags } = optsOf(words); if (flags.length) throw new Error(`line ${line}: shot options: region=X1,Y1,X2,Y2 scale=0.5`);
      for (const k of Object.keys(kv)) if (k !== 'region' && k !== 'scale') throw new Error(`line ${line}: unknown shot option "${k}" (region=, scale=)`);
      const sc = kv.scale === undefined ? undefined : Number(kv.scale); if (sc !== undefined && !(sc > 0 && sc <= 2)) throw new Error(`line ${line}: shot scale is a number in (0, 2]`);
      return A({ action: 'shot', ...(kv.region ? { region: REGION(kv.region, line) } : {}), ...(sc !== undefined ? { scale: sc } : {}) }); }
    case 'scan': { const { kv, flags } = optsOf(tokens(rest));
      for (const k of Object.keys(kv)) if (!['app', 'window', 'role', 'text', 'limit', 'depth', 'max'].includes(k)) throw new Error(`line ${line}: unknown scan option "${k}" (app= window= role= text= limit= depth= max= interactive)`);
      for (const f of flags) if (f !== 'interactive') throw new Error(`line ${line}: unknown scan flag "${f}" (interactive)`);
      const filter: Record<string, unknown> = {}; if (kv.role) filter.role = kv.role; if (kv.text) filter.hasText = kv.text; if (flags.includes('interactive')) filter.interactive = true;
      return A({ action: 'scan', ...(kv.app ? { app: kv.app } : {}), ...(kv.window ? { window: kv.window } : {}), ...(Object.keys(filter).length ? { filter } : {}),
        ...(kv.limit ? { limit: Number(kv.limit) } : {}), ...(kv.depth ? { depth: Number(kv.depth) } : {}), ...(kv.max ? { max: Number(kv.max) } : {}) }); }
    case 'press': return A({ action: 'press', ...targetOf(labelWords(rest, line, 'press', opts.core), line, 'press', opts.core) });
    case 'set_value': { const sep = rest.indexOf(' -- '); if (sep < 0) throw new Error(`line ${line}: set_value REF | ROLE "LABEL" -- TEXT`);
      const t = targetOf(labelWords(rest.slice(0, sep), line, 'set_value', opts.core), line, 'set_value', opts.core); return A({ action: 'set_value', ...t, text: unquote(rest.slice(sep + 4)) }); }
    case 'zoom': { const n = (words[0] ?? '').split(',').map(Number); if (n.length !== 4 || !n.every(Number.isFinite)) throw new Error(`line ${line}: zoom X1,Y1,X2,Y2`); return A({ action: 'zoom', region: n }); }
    case 'screenshot': return A({ action: 'screenshot' });
    case 'wait_window': { if (!words[0]) throw new Error(`line ${line}: wait_window needs a title pattern`); const t = Number(words.at(-1));
      return { line, src, kind: 'wait_window', pattern: Number.isFinite(t) && words.length > 1 ? words.slice(0, -1).join(' ') : rest, timeoutS: Number.isFinite(t) && words.length > 1 ? t : 10 }; }
    case 'set': { if (!words[0]) throw new Error(`line ${line}: set NAME VALUE`); return { line, src, kind: 'set', name: words[0], value: unquote(rest.slice(words[0].length)) }; }
    case 'macro': { if (!words[0]) throw new Error(`line ${line}: macro NAME [k=v …]`);
      // quote-aware k=v tokens: macro login user=bob pw="two words"
      const vars: Record<string, string> = {}; const argsSrc = rest.slice(words[0].length).trim(); let used = 0;
      for (const m of argsSrc.matchAll(/([A-Za-z_]\w*)=("(?:[^"\\]|\\.)*"|\S+)/g)) { vars[m[1]] = unquote(m[2]); used += m[0].length; }
      if (argsSrc.replace(/([A-Za-z_]\w*)=("(?:[^"\\]|\\.)*"|\S+)/g, '').trim()) throw new Error(`line ${line}: macro args are k=v (quote values with spaces)`);
      return { line, src, kind: 'macro', name: words[0], vars }; }
  }
  throw new Error(`line ${line}: unknown command "${verb}" (hotkey key type paste fill click dclick tclick rclick move drag scroll menu shortcut launch focus wait wait_window wait_change wait_until if else end scan press set_value shot return zoom screenshot set macro)`);
}
export const MACRO_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

// ── 0.10: VALIDATE before running (plan §5c item 1, after unqforge's "only what the evidence shows, helpful errors") ──
// Every line is checked with NO screen action: syntax, ${vars} (set lines count, in order), hotkey names + a binding for this platform, key
// combos (modifier names), menu paths against the app's LIVE menu tree when the caller supplies one, macros (exist, nested ≤ 5, no cycles,
// their own lines checked with the merged vars), the launch allow-list, wait_window regexes, coordinates inside the screen when known.
export type ValidateIssue = { line: number; macro?: string; level: 'error' | 'warn'; msg: string; hint?: string };
export type ValidateOptions = {
  vars?: Record<string, string>;
  platform: HotkeyPlatform;
  macos: boolean;                                                      // menu / shortcut lines are macOS-only
  readMacro?: (name: string) => { script: string; vars?: Record<string, string> } | null;
  macroNames?: string[];                                               // for "did you mean"
  menuPaths?: (app: string | undefined, top: string) => string[][] | null;   // the live menu tree under one top menu (null = not available)
  apps?: string[];                                                     // the launch allow-list
  screen?: { width: number; height: number };                         // screenshot-pixel space
  elements?: boolean;                                                  // 0.14: can this backend read the accessibility tree (scan / press / set_value / element conditions)?
  core?: boolean;                                                      // native core backend: its two extra line forms
};
export type ValidateReport = { ok: boolean; steps: number; issues: ValidateIssue[]; menusChecked: boolean };

const KNOWN_MODS = new Set(['cmd', 'command', 'super', 'meta', 'win', 'ctrl', 'control', 'alt', 'option', 'opt', 'shift', 'fn']);
function editDistance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
/** Up to 3 closest candidates (substring matches first, then edit distance ≤ max(2, len/3)). */
export function closest(word: string, candidates: string[]): string[] {
  const w = word.toLowerCase();
  const sub = candidates.filter(c => c.toLowerCase().includes(w) || w.includes(c.toLowerCase()));
  const near = candidates.map(c => [c, editDistance(w, c.toLowerCase())] as const).filter(([, n]) => n <= Math.max(2, Math.round(w.length * 0.4)))
    .sort((x, y) => x[1] - y[1]).map(([c]) => c);
  return [...new Set([...sub, ...near])].slice(0, 3);
}
/** Parse backend.menuList text ("App\nTop > Item\tcmd+s\n…") into paths. */
export function parseMenuList(text: string): string[][] {
  return text.split('\n').slice(1).map(l => l.split('\t')[0].split(' > ').map(s => s.trim())).filter(p => p.length >= 2 && !p.includes('…'));
}
const normTitle = (s: string) => s.toLowerCase().replace(/(…|\.\.\.)$/, '').trim();

export function validateScript(src: string, o: ValidateOptions): ValidateReport {
  const issues: ValidateIssue[] = []; let steps = 0, menusChecked = false;
  const menuCache = new Map<string, string[][] | null>();
  const walk = (text: string, vars: Record<string, string>, stack: string[]) => {
    const macro = stack.at(-1);
    const add = (line: number, level: 'error' | 'warn', msg: string, hint?: string) => issues.push({ line, ...(macro ? { macro } : {}), level, msg, ...(hint ? { hint } : {}) });
    const defined = new Set(Object.keys(vars));
    let ifLine = 0, sawElse = false, returns = 0;                                   // 0.14: one level of if / else / end per text unit (a macro is its own unit)
    const checkCond = (c: Cond, ln: number) => {
      if (c.kind === 'front' || c.kind === 'title' || c.kind === 'window' || c.kind === 'no_window') { try { new RegExp(c.pattern, 'i'); } catch (e: any) { add(ln, 'error', `${c.kind} pattern is not a valid regex: ${e?.message ?? e}`); } }
      else if (c.kind === 'element' || c.kind === 'enabled') { if (o.elements === false) add(ln, 'error', `${c.kind} conditions read the accessibility tree: macOS and Windows only`, 'on X11 use window / title conditions, or changed region=…'); }
      else if (c.kind === 'changed' && c.region && o.screen && (c.region[2] > o.screen.width || c.region[3] > o.screen.height)) add(ln, 'warn', `region ${c.region.join(',')} reaches outside the screenshot (${o.screen.width}×${o.screen.height})`);
    };
    text.split('\n').forEach((raw, i) => {
      const ln = i + 1;
      // variables: unknown ones are errors; parse with placeholders so the rest of the line is still checked
      const missing = [...raw.matchAll(/\$\{([A-Za-z_]\w*)\}/g)].map(m => m[1]).filter(n => !defined.has(n));
      for (const n of new Set(missing)) add(ln, 'error', `variable \${${n}} is not set`, defined.size ? `known: ${[...defined].join(', ')}` : 'pass it in vars, or set it on an earlier line');
      let st: ScriptStep | null = null, perr = '';
      for (const ph of ['0', '0,0']) {
        try { st = parseLine(raw.replace(/\$\{([A-Za-z_]\w*)\}/g, (_x, n) => defined.has(n) ? (vars[n] ?? ph) : ph), ln, { core: o.core }); perr = ''; break; }
        catch (e: any) { perr = String(e?.message ?? e).replace(/^line \d+: /, ''); }
      }
      if (perr) { add(ln, 'error', perr); return; }
      if (!st) return;
      steps++;
      if (st.kind === 'set') { defined.add(st.name); vars = { ...vars, [st.name]: st.value }; return; }
      if (st.kind === 'if') { if (ifLine) add(ln, 'error', 'if inside if: one level only (no nesting, no loops)'); else { ifLine = ln; sawElse = false; } checkCond(st.cond, ln); return; }
      if (st.kind === 'else') { if (!ifLine) add(ln, 'error', 'else without a matching if'); else if (sawElse) add(ln, 'error', 'a second else for the same if'); else sawElse = true; return; }
      if (st.kind === 'end') { if (!ifLine) add(ln, 'error', 'end without a matching if'); ifLine = 0; sawElse = false; return; }
      if (st.kind === 'wait_until') { checkCond(st.cond, ln); if (st.timeoutMs > 120_000) add(ln, 'warn', `wait_until timeout ${st.timeoutMs} ms is long`); return; }
      if (st.kind === 'wait_change') { if (st.region && o.screen && (st.region[2] > o.screen.width || st.region[3] > o.screen.height)) add(ln, 'warn', `region ${st.region.join(',')} reaches outside the screenshot (${o.screen.width}×${o.screen.height})`);
        if (st.timeoutMs > 120_000) add(ln, 'warn', `wait_change timeout ${st.timeoutMs} ms is long`); return; }
      if (st.kind === 'return') { if (ifLine) add(ln, 'error', 'return inside an if block: put it at the top level'); if (st.region && o.screen && (st.region[2] > o.screen.width || st.region[3] > o.screen.height)) add(ln, 'warn', `region ${st.region.join(',')} reaches outside the screenshot (${o.screen.width}×${o.screen.height})`);
        returns++; if (returns > 1) add(ln, 'warn', 'a second return: the LAST one wins'); return; }
      if (st.kind === 'wait_window') { try { new RegExp(st.pattern, 'i'); } catch (e: any) { add(ln, 'error', `wait_window pattern is not a valid regex: ${e?.message ?? e}`); }
        if (st.timeoutS > 300) add(ln, 'warn', `wait_window timeout ${st.timeoutS} s is long`); return; }
      if (st.kind === 'macro') {
        if (stack.includes(st.name)) { add(ln, 'error', `macro ${st.name} calls itself (${[...stack, st.name].join(' → ')})`); return; }
        if (stack.length >= 5) { add(ln, 'error', 'macro nesting deeper than 5'); return; }
        const m = o.readMacro?.(st.name) ?? null;
        if (!m) { const sug = closest(st.name, o.macroNames ?? []); add(ln, 'error', `no saved macro "${st.name}"`, sug.length ? `did you mean ${sug.join(' / ')}?` : 'macro {op:"list"} shows the saved ones'); return; }
        walk(m.script, { ...(m.vars ?? {}), ...vars, ...st.vars }, [...stack, st.name]); return;
      }
      const a = st.action as any;
      switch (a.action) {
        case 'hotkey': {
          const plat = (a.platform ?? o.platform) as HotkeyPlatform, h = own(HOTKEYS, String(a.name));
          if (!h) { const sug = closest(a.name, Object.keys(HOTKEYS)); add(ln, 'error', `unknown hotkey "${a.name}"`, sug.length ? `did you mean ${sug.join(' / ')}?` : 'hotkey {list:true} shows the catalog'); }
          else if (!h[plat]) add(ln, 'error', `hotkey "${a.name}" has no ${plat === 'mac' ? 'macOS' : 'Windows'} binding`, h.note);
          break;
        }
        case 'key':
          for (const combo of String(a.text).trim().split(/\s+/)) {
            const parts = combo.split('+');
            if (parts.some(p => !p)) { add(ln, 'error', `key combo "${combo}" has an empty part`); continue; }
            for (const m of parts.slice(0, -1)) if (!KNOWN_MODS.has(m.toLowerCase())) add(ln, 'error', `"${m}" in "${combo}" is not a modifier`, 'modifiers: cmd ctrl alt/opt shift fn (win/super = cmd)');
          }
          break;
        case 'menu': case 'shortcut': {
          if (!o.macos) { add(ln, 'error', `${a.action} lines are macOS-only`, 'on X11 / inside a Windows VM use hotkeys (alt+letter opens menus)'); break; }
          if (a.action !== 'menu') break;
          const key = `${a.app ?? ''}\u0000${a.path[0]}`;
          if (!menuCache.has(key)) menuCache.set(key, o.menuPaths?.(a.app, a.path[0]) ?? null);
          const tree = menuCache.get(key);
          if (!tree) break;
          menusChecked = true;
          let level = tree;
          for (let d = 0; d < a.path.length; d++) {
            const want = normTitle(a.path[d]);
            const next = level.filter(p => p.length > d && normTitle(p[d]) === want);
            if (!next.length) {
              const sibs = [...new Set(level.filter(p => p.length > d).map(p => p[d]))];
              const sug = closest(a.path[d], sibs);
              add(ln, 'error', `menu "${a.path.slice(0, d + 1).join(' > ')}" not found${a.app ? ` in ${a.app}` : ''}`, sug.length ? `did you mean ${sug.join(' / ')}?` : `there: ${sibs.slice(0, 12).join(', ')}`);
              break;
            }
            level = next;
          }
          break;
        }
        case 'scan': case 'press': case 'set_value':
          if (o.elements === false) add(ln, 'error', `${a.action} lines read the accessibility tree: macOS and Windows only`, 'on X11: screenshot + keys, or a window / title wait_until');
          break;
        case 'launch':
          if (o.apps && !o.apps.includes(a.app)) add(ln, 'error', `"${a.app}" is not in the launch allow-list`, `allowed: ${o.apps.join(', ')} (NEXUS_BROWSER_DESKTOP_APPS)`);
          break;
        case 'wait':
          // field D7 T3 (11-12): models write `wait 1500` meaning MILLISECONDS → 30-s clamped waits, runs 10x slower, only a warning.
          if (!Number.isFinite(a.duration) || a.duration < 0) add(ln, 'error', 'wait needs a number of SECONDS');
          else if (a.duration > 60) add(ln, 'error', `wait ${a.duration} — waits are in SECONDS (did you mean ${a.duration / 1000} s?)`, 'use wait 1 or wait 2; wait_window REGEX waits for the real event');
          else if (a.duration > 10) add(ln, 'warn', `wait ${a.duration} s is long — wait_window REGEX waits for the real event`);
          break;
      }
      if (o.screen) for (const c of [a.coordinate, a.start_coordinate].filter(Array.isArray) as number[][]) {
        if (c[0] < 0 || c[1] < 0 || c[0] > o.screen.width || c[1] > o.screen.height)
          add(ln, 'warn', `coordinate ${c.join(',')} is outside the screenshot (${o.screen.width}×${o.screen.height})`);
      }
    });
    if (ifLine) add(ifLine, 'error', 'if without a matching end');
  };
  walk(src, { ...(o.vars ?? {}) }, []);
  return { ok: !issues.some(i => i.level === 'error'), steps, issues, menusChecked };
}

export function formatValidateReport(r: ValidateReport, liveMenus: 'checked' | 'skipped' | 'unavailable'): string {
  const errs = r.issues.filter(i => i.level === 'error').length, warns = r.issues.length - errs;
  const head = `${r.ok ? 'VALID' : 'INVALID'} — ${r.steps} steps, ${errs} error(s), ${warns} warning(s); nothing was run. menus: ${liveMenus === 'checked' && !r.menusChecked ? 'none in script' : liveMenus}`;
  return [head, ...r.issues.map(i => `${i.level === 'error' ? 'ERROR' : 'warn '} ${i.macro ? `macro ${i.macro} ` : ''}line ${i.line}: ${i.msg}${i.hint ? ` — ${i.hint}` : ''}`)].join('\n');
}

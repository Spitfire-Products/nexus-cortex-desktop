// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Spitfire-Commercial
// Copyright (c) 2025-2026 Spitfire Products. See LICENSE and LICENSE-COMMERCIAL.md.
/**
 * axwindows.ts — the macOS window list, read through the Accessibility API (0.14.0 rc4). Pure: the osascript call is injected, so everything here is unit-tested on Linux.
 *
 * Why: on macOS 15.3.1 the old listing (System Events: `processes.whose({visible:true})` then `p.windows()` per process, every failure swallowed by an empty try / catch) returned an
 * EMPTY list while windows were open ("Can't convert types (-1700)", the same failure class as the 0.11.5 note in desktop.ts). A caller that reads an empty list as "nothing is open" then
 * believes a clean-up worked when it did nothing. The Accessibility API listed every window on the same Mac (verified there by a standalone script; the script below is that script).
 *
 * The rule this file enforces: a window list is either READABLE (every app answered; "(no windows ...)" may then be said) or it carries the failure by name. Never a quiet empty list.
 *   - Accessibility refused every app, or the script could not run, or nothing was enumerated  -> AxWindowsError (the tool answers with an error).
 *   - some apps answered, some did not                                                       -> the rows that were read, then one `WINDOW LIST INCOMPLETE: app "X": ...` line per failing app.
 *   - no row at all but at least one app did not answer                                      -> AxWindowsError (an empty answer cannot be trusted).
 *   - every app answered and there is no window                                              -> `(no windows — the Accessibility API answered for all N apps)`.
 * A window with no title (AX error -25212, kAXErrorNoValue) is a normal window with an empty title; it is not an error.
 */

/** Every line of an incomplete list starts with this (no tab, so the row parsers skip it). */
export const WINDOW_LIST_INCOMPLETE = 'WINDOW LIST INCOMPLETE';
/** kAXErrorNoValue: what a window with no title answers to AXTitle. */
export const AX_NO_VALUE = -25212;

/** AXError codes (HIServices/AXError.h) with plain wording. */
export const AX_ERROR_NAMES: Record<number, string> = {
  [-25200]: 'failure', [-25201]: 'illegal argument', [-25202]: 'invalid UI element', [-25203]: 'invalid observer',
  [-25204]: 'cannot complete: the app did not answer', [-25205]: 'attribute unsupported: the app does not expose its windows to Accessibility',
  [-25206]: 'action unsupported', [-25207]: 'notification unsupported', [-25208]: 'not implemented', [-25209]: 'notification already registered', [-25210]: 'notification not registered',
  [-25211]: 'API disabled: Accessibility is not granted to this process', [-25212]: 'no value', [-25213]: 'parameterized attribute unsupported', [-25214]: 'not enough precision',
};
export const axErrorText = (code: number): string => `AX error ${code} (${AX_ERROR_NAMES[code] ?? 'unknown AX error'})`;

/** The Accessibility listing script (osascript -l JavaScript). It is the script verified on macOS 15.3.1 (AXIsProcessTrusted true, no dialog possible), with three additions that cannot change
 *  what that script printed: the process id, the AXPosition / AXSize descriptions (decoded in TypeScript; absent when they cannot be read), and the error code per app and per window.
 *  FORMS KEPT EXACTLY AS VERIFIED: attribute names go through $('...'), the out-parameter is cast with ObjC.castRefToObject, activationPolicy is compared as Number() (it is a STRING in JXA).
 *  It returns ONE JSON line: {trusted, apps:[{app, pid, err, exc?, wins:[{t, te, p?, s?}]}]}. Reads only: no window is made, no dialog can be raised (AX needs no Automation). */
export const JXA_WINDOWS_AX = `ObjC.import('ApplicationServices'); ObjC.import('AppKit');
function desc(ref) { try { var d = ObjC.unwrap(ObjC.castRefToObject(ref[0]).description); return d === null || d === undefined ? '' : String(d).slice(0, 160); } catch (x) { return ''; } }
function run() {
  var out = { trusted: null, apps: [] };
  try { out.trusted = $.AXIsProcessTrusted() ? true : false; } catch (x) {}
  var apps = $.NSWorkspace.sharedWorkspace.runningApplications;
  for (var i = 0; i < apps.count; i++) {
    var a = apps.objectAtIndex(i); if (Number(a.activationPolicy) !== 0) continue;
    var row = { app: '', pid: -1, err: 0, wins: [] };
    try { row.app = String(ObjC.unwrap(a.localizedName)); row.pid = Number(a.processIdentifier); } catch (x) {}
    try {
      var el = $.AXUIElementCreateApplication(a.processIdentifier), ref = Ref();
      var err = $.AXUIElementCopyAttributeValue(el, $('AXWindows'), ref);
      if (err !== 0) { row.err = err; }
      else {
        var arr = ObjC.castRefToObject(ref[0]), n = arr.count;
        for (var j = 0; j < n; j++) {
          var w = arr.objectAtIndex(j), tref = Ref(), e2 = $.AXUIElementCopyAttributeValue(w, $('AXTitle'), tref), win = { t: '', te: 0 };
          if (e2 === 0) { try { var u = ObjC.unwrap(ObjC.castRefToObject(tref[0])); win.t = u === null || u === undefined ? '' : String(u); } catch (x) { win.te = -1; } } else { win.te = e2; }
          try { var pref = Ref(), pe = $.AXUIElementCopyAttributeValue(w, $('AXPosition'), pref); if (pe === 0) { win.p = desc(pref); } } catch (x) {}
          try { var sref = Ref(), se = $.AXUIElementCopyAttributeValue(w, $('AXSize'), sref); if (se === 0) { win.s = desc(sref); } } catch (x) {}
          row.wins.push(win);
        }
      }
    } catch (x) { row.exc = String(x && x.message ? x.message : x).slice(0, 200); }
    out.apps.push(row);
  }
  return JSON.stringify(out);
}`;

/** The System Events listing, kept ONLY as the interactive fallback (a person at the keyboard can answer the Automation dialog). Unlike the 0.14.0 rc3 script it reports every per-process failure. */
export const JXA_WINDOWS_SYSTEM_EVENTS = `function run() {
  var se = Application('System Events'), out = { n: 0, rows: [], errs: [] };
  se.processes.whose({ visible: true })().forEach(function (p) {
    var nm = ''; out.n++; try { nm = String(p.name()); } catch (x) {}
    try { p.windows().forEach(function (w) {
      var t = '', g = ''; try { t = w.name(); } catch (x) {} try { var pos = w.position(), sz = w.size(); g = pos[0] + ',' + pos[1] + ' ' + sz[0] + 'x' + sz[1]; } catch (x) {}
      out.rows.push({ a: nm, t: t === null || t === undefined ? '' : String(t), g: g }); }); }
    catch (x) { out.errs.push({ a: nm, m: String(x && x.message ? x.message : x).slice(0, 160) }); } });
  return JSON.stringify(out);
}`;

// ── the answer, as data ─────────────────────────────────────────────────────────────────────────────────────────────────
export interface AxWindowRaw { t: string; te: number; p?: string; s?: string }
export interface AxAppRaw { app: string; pid: number; err: number; exc?: string; wins: AxWindowRaw[] }
export interface AxListingRaw { trusted: boolean | null; apps: AxAppRaw[] }
export interface AxProblem { app: string; code: number | null; text: string }
export interface AxWindowRow { app: string; title: string; x?: number; y?: number; w?: number; h?: number; geometry: string }
export interface AxWindowList {
  /** the text the `windows` action returns for a readable list (rows, then one WINDOW LIST INCOMPLETE line per failing app; or the "(no windows ...)" line) */
  text: string;
  rows: AxWindowRow[]; problems: AxProblem[];
  /** apps (regular, activationPolicy 0) that were asked / that answered the window question */
  appsAsked: number; appsOk: number; trusted: boolean | null;
}
/** The list could not be read (or cannot support an "empty" claim). The message says why and never reads like "no windows". `list` carries what WAS read, when anything was. */
export class AxWindowsError extends Error { code = 'AX_WINDOWS_UNREADABLE'; list?: AxWindowList; constructor(message: string, list?: AxWindowList) { super(message); this.list = list; } }

/** One row = one line: tabs, newlines and other control characters in a title become a space (the listing is tab-separated, one window per line). Per character, so a caller can apply it to both sides of a comparison. */
export const cleanCell = (s: unknown): string => String(s ?? '').replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, ' ');

/** `x:12.000000 y:34.000000` (the description of an AXValue holding a CGPoint) -> numbers; null when the text is not that. */
export function parseAxPoint(d: string | undefined): { x: number; y: number } | null {
  const m = /\bx:\s*(-?\d+(?:\.\d+)?)\s+y:\s*(-?\d+(?:\.\d+)?)/.exec(d ?? ''); return m ? { x: Math.round(Number(m[1])), y: Math.round(Number(m[2])) } : null;
}
/** `w:600.000000 h:400.000000` (a CGSize) -> numbers; null when the text is not that. */
export function parseAxSize(d: string | undefined): { w: number; h: number } | null {
  const m = /\bw:\s*(-?\d+(?:\.\d+)?)\s+h:\s*(-?\d+(?:\.\d+)?)/.exec(d ?? ''); return m ? { w: Math.round(Number(m[1])), h: Math.round(Number(m[2])) } : null;
}
/** The third column, in the shape the older listing used (`x,y WxH`). A part that cannot be decoded is `?` (the same placeholder the X11 listing uses); no consumer reads this column. */
export const geometryText = (p: { x: number; y: number } | null, s: { w: number; h: number } | null): string => `${p ? `${p.x},${p.y}` : '?,?'} ${s ? `${s.w}x${s.h}` : '?x?'}`;

/** Parse what JXA_WINDOWS_AX printed (the last non-empty line). Throws AxWindowsError when it is not that. */
export function parseAxListing(stdout: string): AxListingRaw {
  const line = String(stdout ?? '').trim().split('\n').filter((l) => l.trim()).pop() ?? '';
  let j: any; try { j = JSON.parse(line); } catch { throw new AxWindowsError(`the window list could not be read — the Accessibility script printed nothing readable (${JSON.stringify(line.slice(0, 120))}). This is NOT "no windows".`); }
  if (!j || !Array.isArray(j.apps)) throw new AxWindowsError('the window list could not be read — the Accessibility script answered without an app list. This is NOT "no windows".');
  return { trusted: typeof j.trusted === 'boolean' ? j.trusted : null, apps: j.apps.map((a: any): AxAppRaw => ({ app: String(a?.app ?? ''), pid: Number(a?.pid ?? -1), err: Number(a?.err ?? 0) || 0, ...(a?.exc ? { exc: String(a.exc) } : {}),
    wins: Array.isArray(a?.wins) ? a.wins.map((w: any): AxWindowRaw => ({ t: String(w?.t ?? ''), te: Number(w?.te ?? 0) || 0, ...(typeof w?.p === 'string' ? { p: w.p } : {}), ...(typeof w?.s === 'string' ? { s: w.s } : {}) })) : [] })) };
}

/** The pure part: rows, problems and counts from the raw answer. Never throws. */
export function summarizeAx(raw: AxListingRaw): Omit<AxWindowList, 'text'> {
  const rows: AxWindowRow[] = []; const problems: AxProblem[] = []; const seen = new Set<string>(); let ok = 0;
  const problem = (app: string, code: number | null, text: string) => { const k = `${app}\u0000${text}`; if (!seen.has(k)) { seen.add(k); problems.push({ app, code, text }); } };
  for (const a of raw.apps) {
    const app = cleanCell(a.app || `pid ${a.pid}`);
    if (a.exc) problem(app, null, `script error ${JSON.stringify(a.exc.slice(0, 120))} while reading its windows`);   // the windows read before the error are still listed
    else if (a.err !== 0) { problem(app, a.err, `${axErrorText(a.err)} reading its windows`); continue; }
    else ok++;
    for (const w of a.wins) {
      if (w.te !== 0 && w.te !== AX_NO_VALUE) problem(app, w.te === -1 ? null : w.te, w.te === -1 ? 'the title of one of its windows could not be decoded' : `${axErrorText(w.te)} reading the title of one of its windows`);   // -25212 = a window with no title
      const p = parseAxPoint(w.p), s = parseAxSize(w.s);
      rows.push({ app, title: cleanCell(w.te === 0 ? w.t : ''), ...(p ? { x: p.x, y: p.y } : {}), ...(s ? { w: s.w, h: s.h } : {}), geometry: geometryText(p, s) });
    }
  }
  return { rows, problems, appsAsked: raw.apps.length, appsOk: ok, trusted: raw.trusted };
}

/** `AX error -25204 (…) for Foo, Bar (+2 more)`, grouped by what went wrong, for an error message. */
export function describeProblems(ps: AxProblem[], max = 4): string {
  const by = new Map<string, string[]>();
  for (const p of ps) { const k = p.text.replace(/ (reading|while reading) .*$/, ''); const l = by.get(k) ?? []; if (!l.includes(p.app)) l.push(p.app); by.set(k, l); }
  let left = max; const parts: string[] = [];
  for (const [k, apps] of by) { const take = apps.slice(0, Math.max(1, left)); left -= take.length; parts.push(`${k} for ${take.map((a) => JSON.stringify(a)).join(', ')}${apps.length > take.length ? ` (+${apps.length - take.length} more)` : ''}`); }
  return parts.join('; ');
}

const NOT_NONE = 'This is NOT "no windows".';
/** Why this answer cannot be used as a window list (null = usable, possibly with problems listed). */
export function blindReason(l: Omit<AxWindowList, 'text'>): string | null {
  if (l.trusted === false) return `the window list could not be read — Accessibility is not granted to the process that ran the listing (AXIsProcessTrusted is false${l.problems.length ? `; ${describeProblems(l.problems)}` : ''}). Grant Accessibility to the app that runs this agent (nexus-desktop doctor; nexus-desktop setup-permissions once at the keyboard), then restart that app. ${NOT_NONE}`;
  if (l.appsAsked === 0) return `the window list could not be read — macOS reported no running regular app, so there is nothing to ask. ${NOT_NONE}`;
  if (l.appsOk === 0) return `the window list could not be read — the Accessibility API refused every app: ${describeProblems(l.problems)}. ${NOT_NONE}`;
  if (l.rows.length === 0 && l.problems.length) return `the window list could not be read completely — no window was seen in the ${l.appsOk} app(s) that answered, but ${new Set(l.problems.map((p) => p.app)).size} app(s) did not: ${describeProblems(l.problems)}. Nothing can be said about their windows. ${NOT_NONE}`;
  return null;
}

/** One line of an incomplete list. The app is JSON-quoted so a name with odd characters stays one parseable line. */
export const problemLine = (p: AxProblem): string => `${WINDOW_LIST_INCOMPLETE}: app ${JSON.stringify(p.app)}: ${p.text}`;
/** The listing text for an answer that is usable. */
export function listingText(l: Omit<AxWindowList, 'text'>, answeredBy = 'the Accessibility API'): string {
  const lines = l.rows.map((r) => `${r.app}\t${r.title}\t${r.geometry}`);
  for (const p of l.problems) lines.push(problemLine(p));
  if (!l.rows.length && !l.problems.length) return `(no windows — ${answeredBy} answered for all ${l.appsOk} apps)`;
  return lines.join('\n');
}

/** The problem lines of a listing text (any backend's): [{app, message}]. A window title never matches: rows have tabs, these lines start with the marker. */
export function windowListProblems(text: string): Array<{ app: string; message: string }> {
  const out: Array<{ app: string; message: string }> = [];
  for (const line of String(text ?? '').split('\n')) {
    if (!line.startsWith(`${WINDOW_LIST_INCOMPLETE}: app `)) continue;
    const m = /^WINDOW LIST INCOMPLETE: app ("(?:[^"\\]|\\.)*"): (.*)$/.exec(line); if (!m) { out.push({ app: '', message: line.slice(WINDOW_LIST_INCOMPLETE.length + 2) }); continue; }
    let app = ''; try { app = JSON.parse(m[1]); } catch { app = m[1]; }
    out.push({ app, message: m[2] });
  }
  return out;
}
/** A line of a listing that is a note, not a window (the "(no windows ...)" line of any backend, or an incomplete-list line). */
export const isWindowNoteLine = (line: string): boolean => /^\(no (visible )?windows/i.test(line) || line.startsWith(`${WINDOW_LIST_INCOMPLETE}: `);
export const describeWindowProblems = (ps: Array<{ app: string; message: string }>, max = 3): string => `${ps.slice(0, max).map((p) => `${JSON.stringify(p.app)}: ${p.message}`).join('; ')}${ps.length > max ? ` (+${ps.length - max} more)` : ''}`;

export interface AxRead { raw: AxListingRaw; list: AxWindowList; /** why the answer cannot be used as a window list (null = usable) */ blind: string | null }
/** Run the listing script and interpret it. Does not throw for an unusable ANSWER (`blind` says why: the probe wants the raw data too); it throws only when the script could not run or printed nothing readable. */
export async function readAxListing(runJxa: (script: string) => Promise<string>): Promise<AxRead> {
  let out: string;
  try { out = await runJxa(JXA_WINDOWS_AX); }
  catch (e: any) { throw new AxWindowsError(`the window list could not be read — the Accessibility script failed to run: ${String(e?.message ?? e).slice(0, 300)}. ${NOT_NONE}`); }
  const raw = parseAxListing(out); const s = summarizeAx(raw); const blind = blindReason(s);
  return { raw, list: { ...s, text: blind ? '' : listingText(s) }, blind };
}
/** The window list the `windows` action prints: the text of a usable answer, or an AxWindowsError naming what failed. */
export async function listWindowsAx(runJxa: (script: string) => Promise<string>): Promise<AxWindowList> {
  const r = await readAxListing(runJxa);
  if (r.blind) throw new AxWindowsError(r.blind, r.list);
  return r.list;
}

// ── the interactive fallback's answer (System Events), with the same rules ─────────────────────────────────────────────
export function listFromSystemEvents(stdout: string): AxWindowList {
  const line = String(stdout ?? '').trim().split('\n').filter((l) => l.trim()).pop() ?? '';
  let j: any; try { j = JSON.parse(line); } catch { throw new AxWindowsError(`the System Events window list printed nothing readable (${JSON.stringify(line.slice(0, 120))}). ${NOT_NONE}`); }
  const rows: AxWindowRow[] = (Array.isArray(j?.rows) ? j.rows : []).map((r: any): AxWindowRow => ({ app: cleanCell(r?.a), title: cleanCell(r?.t), geometry: String(r?.g || '?,? ?x?') }));
  const problems: AxProblem[] = (Array.isArray(j?.errs) ? j.errs : []).map((e: any): AxProblem => ({ app: cleanCell(e?.a) || '?', code: null, text: `System Events error ${JSON.stringify(String(e?.m ?? '').slice(0, 120))} reading its windows` }));
  const n = Number(j?.n ?? 0), ok = Math.max(0, n - problems.length);
  const s = { rows, problems, appsAsked: n, appsOk: ok, trusted: null as boolean | null };
  const blind = n === 0 ? `the System Events window list found no visible process. ${NOT_NONE}` : ok === 0 ? `System Events refused every visible app: ${describeProblems(problems)}. ${NOT_NONE}` : blindReason(s);
  if (blind) throw new AxWindowsError(blind, { ...s, text: '' });
  return { ...s, text: listingText(s, 'System Events') };
}

// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Spitfire-Commercial
// Copyright (c) 2025-2026 Spitfire Products. See LICENSE and LICENSE-COMMERCIAL.md.
// preflight.ts (0.15) — STATE-BOUND ACTIONS. An address from `scan` (e12) is a row of one scan. Between that scan and the click the window can move, close, or have a
// dialog opened over it. This module is the pure part of the check that runs just before an addressed pointer action reaches the operating system: it compares what the scan
// remembered about the window that owns the row (identity, frame) with a live read of the window stack (front first), and answers with one of three outcomes per check:
// `ok`, `failed: ...` (the action is refused) or `not_checked: <reason>` (the platform could not read it; never reported as ok).
// Nothing here touches the operating system or the clock: the controller (desktop.ts) reads the stack and calls evaluatePreflight(); tests call it directly.
import { createHash } from 'node:crypto';
import type { StackContext, StackRect, StackWin, WindowStack } from './observe.js';

/** The window that owns a scanned row, in SCREENSHOT pixels. `th` = 8 hex of a hash of its title (the memo never gets more of the title than the scan already shows). */
export type OwnerWin = { id: string; /** 0.15.0-rc4: the same window as an identity that carries its KIND (`cg:1234`, `x11:62914561`, `hwnd:197056`); `id` stays the bare backend id the preflight matches against the stack. See `sameWindow`. */ ident?: string; pid?: number; app: string; th: string; x: number; y: number; w: number; h: number };
/** What a verb sends with an addressed pointer action: the row's address, the scan it came from, the window that owns it, the click point (screenshot px). */
export type Bind = { ref: string; /** the id of the CURRENT scan (the memo's) */ state_id?: string; /** rc4: the state_id the caller passed with this call (absent when none): the audit row records both */ state_id_given?: string; win: OwnerWin | null; x: number; y: number; /** mutating actions since that scan (audit only; never a reason to refuse) */ acts?: number; /** why `win` is empty */ why?: string };
export type PreflightOut = { identity: string; bounds: string; topmost: string; ms: number; notes?: string[] };
export type PreflightResult = { out: PreflightOut; refusal?: string };

/** The frame of a window may differ from the scan's by this many screenshot pixels before the action is refused. */
export const BOUNDS_TOLERANCE_PX = 2;

/** NEXUS_DESKTOP_PREFLIGHT=off|0|false|no turns the live check off (the state_id comparison in the verb layer stays). An explicit option wins over the variable. */
export function preflightEnabled(env: Record<string, string | undefined> = process.env, opt?: boolean): boolean {
  if (typeof opt === 'boolean') return opt;
  return !/^(0|off|false|no)$/i.test((env.NEXUS_DESKTOP_PREFLIGHT ?? '').trim());
}
export const titleHash = (s: string): string => createHash('sha1').update(String(s ?? '')).digest('hex').slice(0, 8);

const normApp = (s: string) => String(s ?? '').toLowerCase().replace(/\.(app|exe)$/, '').trim();
/** Is `a` (a stack window's owner) the application `b` (the scan's)? Equal, or one contains the other (three characters at least). */
export const appMatches = (a: string, b: string): boolean => { const x = normApp(a), y = normApp(b); if (!x || !y) return false; return x === y || (Math.min(x.length, y.length) >= 3 && (x.includes(y) || y.includes(x))); };

/** A stack in screen units -> screenshot pixels (rounded), same order (front first). */
export function stackToPx(stack: StackWin[], f: number): StackWin[] {
  const r = (n: number) => Math.round(n / f);
  return stack.map(w => ({ ...w, x: r(w.x), y: r(w.y), w: r(w.w), h: r(w.h) }));
}
/** The context of a stack read (displays) in screenshot pixels too, same factor as stackToPx. */
export function stackCtxToPx(ctx: StackContext | undefined, f: number): StackContext | undefined {
  if (!ctx) return undefined; const r = (n: number) => Math.round(n / f);
  return { ...ctx, ...(ctx.displays ? { displays: ctx.displays.map(d => ({ x: r(d.x), y: r(d.y), w: r(d.w), h: r(d.h) })) } : {}) };
}
const contains = (w: StackWin, x: number, y: number) => x >= w.x && x < w.x + w.w && y >= w.y && y < w.y + w.h;
const visible = (w: StackWin) => !w.min && w.w > 0 && w.h > 0;

/** WHICH WINDOW OF AN APPLICATION IS "THE WINDOW" (rc5). ONE function, used by the scan's owner pick (pickOwner) and by the front read of the keys rule (pickFront) alike, so both name the same window.
 *  Field (macOS, a text editor, one typed character): the application had THREE ordinary (layer 0) windows, newest in front: two small UNTITLED ones (44x22 and 60x45: the system's own text-suggestion
 *  bubbles, present while uncommitted text exists) and the document (646x418, titled). The front read took the 60x45 bubble, its id differed from the scanned document's, and the next key was refused.
 *  THE RULE, among the application's visible windows at layer 0 (front first; a platform with no layers, X11 and Windows, is exempt from every size rule below and keeps the stack order):
 *    (c) a window under MIN_ORDINARY_PX (40) in BOTH directions is never the window; one under it in a single direction (a thin strip) is skipped while a bigger window exists, and is the answer only when nothing else is.
 *    (a) when ANY of them has a title, an UNTITLED window smaller than a document (under MIN_DOCUMENT_W 200 wide or MIN_DOCUMENT_H 120 tall) is skipped as bubble-sized; the first of the rest, front to back, is the window.
 *        200x120 is far below any document or dialog window (the smallest ordinary application windows are 300x200 and up) and far above the bubbles seen (60x45 and smaller), so it sits in the empty gap between them.
 *        A titled window counts however small (a titled palette is a window the user can address; bubbles have no title), a big untitled window ("Untitled" with an empty title, 500x400) still counts.
 *    (b) when NONE has a title (macOS withholds titles without Screen Recording): the first document-sized window, front to back (a switch between two documents of the application is still seen as a change of
 *        window); with none document-sized, the LARGEST by area (the brief's rule: the real window is the big one) -- never the largest among document-sized ones, because that would hide a switch between two documents.
 *  Where the backend says which window is the application's main one (macOS: the front window's title from state(), `main`), and exactly ONE candidate has that title, that window is preferred over the rule.
 *  `why` says which clause decided (doctor --front prints it); `skipped` lists what was left out and why. Pure. */
export const MIN_ORDINARY_PX = 40;
export const MIN_DOCUMENT_W = 200;
export const MIN_DOCUMENT_H = 120;
export type RealWhy = 'main-window' | 'titled' | 'document-sized' | 'largest' | 'only' | 'unfiltered';
export type RealSkip = { win: StackWin; why: 'tiny' | 'bubble-sized' };
export type RealPick = { ordered: StackWin[]; why: RealWhy; skipped: RealSkip[] };
export function chooseRealWindow(base: StackWin[], main?: { title?: string }): RealPick {
  const layered = (w: StackWin) => w.layer !== undefined;
  const skipped: RealSkip[] = [];
  if (!base.some(layered)) return { ordered: base, why: base.length === 1 ? 'only' : 'unfiltered', skipped };
  const thin = (w: StackWin) => layered(w) && (w.w < MIN_ORDINARY_PX || w.h < MIN_ORDINARY_PX);
  const dot = (w: StackWin) => layered(w) && w.w < MIN_ORDINARY_PX && w.h < MIN_ORDINARY_PX;
  const list = base.filter(w => !thin(w));
  if (!list.length) {   // only thin things: a strip is still an answer (no empty answer from a filter); a speck under 40 px both ways never is
    for (const w of base) if (dot(w)) skipped.push({ win: w, why: 'tiny' });
    return { ordered: base.filter(w => !dot(w)), why: 'only', skipped };
  }
  for (const w of base) if (thin(w)) skipped.push({ win: w, why: 'tiny' });
  const bubble = (w: StackWin) => layered(w) && !w.title && (w.w < MIN_DOCUMENT_W || w.h < MIN_DOCUMENT_H);
  const anyTitled = list.some(w => w.title); const docs = list.filter(w => !bubble(w));
  let ordered: StackWin[]; let why: RealWhy;
  if (docs.length) { for (const w of list) if (bubble(w)) skipped.push({ win: w, why: 'bubble-sized' }); ordered = docs; why = anyTitled && ordered[0].title ? 'titled' : 'document-sized'; }
  else { ordered = list.map((w, i) => ({ w, i })).sort((p, q) => q.w.w * q.w.h - p.w.w * p.w.h || p.i - q.i).map(x => x.w); why = 'largest'; }   // none titled, none document-sized
  const mt = typeof main?.title === 'string' ? main.title : '';
  if (mt) { const hit = ordered.filter(w => layered(w) && w.title === mt); if (hit.length === 1) { ordered = [hit[0], ...ordered.filter(w => w !== hit[0])]; why = 'main-window'; } }
  if (ordered.length === 1 && why !== 'main-window' && !skipped.length) why = 'only';
  return { ordered, why, skipped };
}
/** An application's candidate windows (visible, belonging; layer 0 where the platform has layers, else for an owner any layer) -> the real windows, front first (see chooseRealWindow). */
function ordinaryOf(stack: StackWin[], belongs: (w: StackWin) => boolean, layer0Only: boolean, main?: { title?: string }): StackWin[] { return explainOrdinary(stack, belongs, layer0Only, main).ordered; }
function explainOrdinary(stack: StackWin[], belongs: (w: StackWin) => boolean, layer0Only: boolean, main?: { title?: string }): RealPick & { candidates: StackWin[] } {
  const all = stack.filter(w => visible(w) && belongs(w));
  const l0 = all.filter(w => (w.layer ?? 0) === 0); const base = l0.length || layer0Only ? l0 : all;   // an ordinary window before a floating panel of the same application
  return { ...chooseRealWindow(base, main), candidates: base };
}
/** The window that owns the rows of an ELEMENT scan: of the scanned application's windows (front first) the one with the scanned title, else the frontmost. null = none found. */
export function pickOwner(stackPx: StackWin[], app: string, windowTitle: string): OwnerWin | null {
  const cand = ordinaryOf(stackPx, w => appMatches(w.app, app), false);
  const hit = cand.find(w => w.title && windowTitle && w.title === windowTitle) ?? cand[0];
  return hit ? { id: hit.id, ...(hit.pid !== undefined ? { pid: hit.pid } : {}), app: hit.app, th: titleHash(hit.title ?? windowTitle), x: hit.x, y: hit.y, w: hit.w, h: hit.h } : null;
}

/** A window above layer 0 that covers at least this share of a display is a candidate system overlay (see isSystemOverlay). */
export const OVERLAY_SHARE = 0.95;
const area = (r: StackRect) => Math.max(0, r.w) * Math.max(0, r.h);
const overlap = (a: StackRect, b: StackRect) => area({ x: Math.max(a.x, b.x), y: Math.max(a.y, b.y), w: Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h: Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) });
/** Does the window `w` belong to the application (process id when both sides have one, else the application name)? */
const belongsTo = (w: StackWin, who: { pid?: number; app?: string }): boolean => (w.pid !== undefined && who.pid !== undefined ? w.pid === who.pid : !!who.app && appMatches(w.app, who.app));
/** The frontmost application of a stack read: what the read reported, else the owner of the front-most ordinary (layer 0) window. null = unknown. */
export function frontOwner(stackPx: StackWin[], ctx?: StackContext): { pid?: number; app?: string } | null {
  if (ctx && (ctx.frontPid !== undefined || ctx.frontApp)) return { ...(ctx.frontPid !== undefined ? { pid: ctx.frontPid } : {}), ...(ctx.frontApp ? { app: ctx.frontApp } : {}) };
  const w = stackPx.find(x => visible(x) && (x.layer ?? 0) === 0);
  return w ? { ...(w.pid !== undefined ? { pid: w.pid } : {}), app: w.app } : null;
}
/** The displays the overlay rule measures against: the ones the backend reported, else the bounding box of every window at layer 0 and below (null = neither). */
function displaysOf(stackPx: StackWin[], ctx?: StackContext): StackRect[] | null {
  if (ctx?.displays?.length) return ctx.displays;
  const base = stackPx.filter(w => visible(w) && (w.layer ?? 0) <= 0); if (!base.length) return null;
  const x1 = Math.min(...base.map(w => w.x)), y1 = Math.min(...base.map(w => w.y)), x2 = Math.max(...base.map(w => w.x + w.w)), y2 = Math.max(...base.map(w => w.y + w.h));
  return [{ x: x1, y: y1, w: x2 - x1, h: y2 - y1 }];
}
/** SYSTEM OVERLAY (macOS, field: an invisible "Screenshot" window at layer 24 spans the whole screen and sat above every point, so every addressed click was refused as covered). It is a window
 *  ABOVE layer 0 that spans (at least OVERLAY_SHARE of) a display and belongs neither to the frontmost application nor to the application of the target's window. Everything else above layer 0
 *  still covers: the Dock strip, status items, floating and modal panels, popup menus, a full-screen window of the front application or of the target's own. A stack with no layers (X11, Windows) has none. */
export function isSystemOverlay(w: StackWin, owner: OwnerWin, stackPx: StackWin[], ctx?: StackContext): boolean {
  if (!(typeof w.layer === 'number' && w.layer > 0)) return false;
  const front = frontOwner(stackPx, ctx); if (!front) return false;   // the front application is unknown: nothing can be shown to be foreign, so it keeps covering
  if (belongsTo(w, front) || belongsTo(w, owner)) return false;
  const disp = displaysOf(stackPx, ctx); if (!disp) return false;
  return disp.some(d => area(d) > 0 && overlap(w, d) / area(d) >= OVERLAY_SHARE);
}
/** The window of the front application that is in front: of a stack (front first) the first real window (see chooseRealWindow) of the application with this process id, else with this name. null = none. */
export function pickFront(stack: StackWin[], front: { pid?: number; app?: string; /** the application's main window title where the backend reads one (macOS state()) */ title?: string }): StackWin | null {
  return ordinaryOf(stack, w => belongsTo(w, front), true, { title: front.title })[0] ?? null;
}
/** pickFront with its reasons, for `nexus-desktop doctor --front`: the pick, the clause that decided, what was skipped and why, and the candidates it chose among. */
export function explainFront(stack: StackWin[], front: { pid?: number; app?: string; title?: string }): { pick: StackWin | null; why: RealWhy | 'none'; skipped: RealSkip[]; candidates: StackWin[] } {
  const r = explainOrdinary(stack, w => belongsTo(w, front), true, { title: front.title });
  return { pick: r.ordered[0] ?? null, why: r.ordered.length ? r.why : 'none', skipped: r.skipped, candidates: r.candidates };
}
/** Names an application by what a window says it is, ignoring case and a trailing .app / .exe: exact, not "contains". */
export const sameAppName = (a: string, b: string): boolean => { const x = normApp(a), y = normApp(b); return !!x && x === y; };
export type Ident = { id?: string; app: string; title?: string; th?: string };

// ── WINDOW IDENTITY (rc4). The keys-and-text rule asks "is the front window the window you looked at?". It answers with window ids when it can, and an id is only comparable with an id of the SAME KIND:
//   an id is carried as `<kind>:<value>` — `cg:1234` (macOS: kCGWindowNumber, the window server's number), `x11:62914561` (X11: the X window id, decimal), `hwnd:197056` (Windows: the window handle),
//   `ax:...` (a macOS state() read that reports an id; the real one never does, only test fakes). Which kind each backend uses, and from which read:
//     macOS    the look (scan)  = pickOwner over backend.windowStack()  (JXA_WINDOW_STACK, CGWindowListCopyWindowInfo)           -> `cg:`   (src/desktop.ts scanOwner + verb_scan look_id)
//              the front window = pickFront over the SAME backend.windowStack() read (front pid first), same filter (ordinaryOf)      -> `cg:`   (src/desktop.ts frontWindowNow)
//              state() has no window id on macOS (System Events lists names), so it never contributes one
//     X11      the look = pickOwner over windowStack() (xdotool search, decimal ids); a window-level scan row = state().windows ids   -> `x11:`  (the same decimal ids)
//              the front window = state().frontId (xdotool getactivewindow, or the window under the pointer on a display with no window manager) -> `x11:`
//     Windows  the look = pickOwner over windowStack() (helper `windows`); the front window = state().frontId (the helper's foreground window) -> `hwnd:` (the same handles)
//   Two sides that have no id, or ids of different kinds, are compared by application + title instead (never by a bare id): a mismatch of kinds can make the rule more lenient about the title, never compare 1234 with 1234 of another kind.
const KIND = /^([a-z][a-z0-9]{0,7}):(.+)$/;
export const idKindOf = (id?: string): string | undefined => (id ? KIND.exec(id)?.[1] : undefined);
/** `<kind>:<value>`; no value = no id. */
export const tagId = (kind: string, raw: string | undefined | null): string | undefined => (raw !== undefined && raw !== null && String(raw) !== '' ? `${kind}:${raw}` : undefined);
/** The kind of window id a backend (by its name) and a read source ('stack' = windowStack(), 'state' = state()) give. */
export function idKindFor(backendName: string, source: 'stack' | 'state'): string {
  if (/^macos/i.test(backendName)) return source === 'stack' ? 'cg' : 'ax';
  if (/^x11/i.test(backendName)) return 'x11';
  if (/^windows/i.test(backendName)) return 'hwnd';
  return source === 'stack' ? 'st' : 'sn';
}
/** How two windows compare: by ids (both have an id of the same kind), or by application + title (`app` = a side has no title, so only the application was compared). */
export function compareWindows(a: Ident, b: Ident): { same: boolean; by: 'ids' | 'title' | 'app' } {
  const ka = idKindOf(a.id), kb = idKindOf(b.id);
  if (a.id && b.id && ka && kb && ka === kb) return { same: a.id === b.id, by: 'ids' };
  if (!appMatches(a.app, b.app)) return { same: false, by: 'title' };
  const ha = a.th ?? (a.title ? titleHash(a.title) : undefined), hb = b.th ?? (b.title ? titleHash(b.title) : undefined);
  return ha === undefined || hb === undefined ? { same: true, by: 'app' } : { same: ha === hb, by: 'title' };
}
/** Is `a` the same window as `b`? Both have an id of the same kind: the ids. Otherwise the same application and (where both sides know a title) the same title. */
export const sameWindow = (a: Ident, b: Ident): boolean => compareWindows(a, b).same;

/** The three checks. `stackPx` = the live stack in screenshot pixels, front first; `nameOf` finds an application name for a window the stack could not name (the covering one). */
export function evaluatePreflight(b: Bind, stackPx: StackWin[], ms: number, nameOf?: (id: string) => string, notes: string[] = [], ctx?: StackContext): PreflightResult {
  const o = b.win!; const out: PreflightOut = { identity: 'ok', bounds: 'ok', topmost: 'ok', ms, ...(notes.length ? { notes: [...notes] } : {}) };
  const mine = stackPx.find(w => w.id === o.id);
  if (!mine || (o.pid !== undefined && mine.pid !== undefined && mine.pid !== o.pid)) {
    out.identity = 'failed: the window is gone'; out.bounds = 'not_checked: the window is gone'; out.topmost = 'not_checked: the window is gone';
    return { out, refusal: `stale: the window of ${b.ref} is gone; scan again` };
  }
  const dx = Math.max(Math.abs(mine.x - o.x), Math.abs(mine.y - o.y), Math.abs(mine.w - o.w), Math.abs(mine.h - o.h));
  if (dx > BOUNDS_TOLERANCE_PX) {
    out.bounds = `failed: the frame differs by ${dx} px`; out.topmost = 'not_checked: the window moved';
    return { out, refusal: `stale: the window of ${b.ref} moved or was resized since the scan; scan again` };
  }
  // the front-most window at the point; a system overlay (isSystemOverlay) is looked through, and named in the notes so the audit row shows it
  let top: StackWin | undefined; const seen = new Set<string>();
  for (const w of stackPx) {
    if (!visible(w) || !contains(w, b.x, b.y)) continue;
    if (w.id !== o.id && isSystemOverlay(w, o, stackPx, ctx)) { const n = `ignored a full-screen overlay of ${JSON.stringify(w.app || 'an application')} at layer ${w.layer}`; if (!seen.has(n)) { seen.add(n); (out.notes ??= []).push(n); } continue; }
    top = w; break;
  }
  if (!top) { out.topmost = 'not_checked: the point is outside every window'; return { out }; }
  if (top.id !== o.id) {
    const who = (top.app && top.app !== '?' ? top.app : nameOf?.(top.id)) || '';
    out.topmost = `failed: another window is on top at ${b.x},${b.y}`;
    return { out, refusal: `covered: ${who ? JSON.stringify(who) : 'another window'} is on top of ${b.ref} at ${b.x},${b.y}; scan again or bring the window forward` };
  }
  return { out };
}

/** All three checks not_checked, for one reason (no owner known, no stack on this backend, the read failed, the switch is off). */
export const notChecked = (reason: string, ms = 0, notes: string[] = []): PreflightOut => ({ identity: `not_checked: ${reason}`, bounds: `not_checked: ${reason}`, topmost: `not_checked: ${reason}`, ms, ...(notes.length ? { notes } : {}) });

/** One short string for the audit row: the refusal line, `ok`, or which checks were not made. */
export function summarizePreflight(p: { out?: PreflightOut; refusal?: string } | undefined | null): string {
  if (p?.refusal) return p.refusal;
  if (!p?.out) return 'not_run';
  const bad = (['identity', 'bounds', 'topmost'] as const).filter(k => p.out![k] !== 'ok');
  return bad.length ? `partial: ${bad.map(k => `${k} ${p.out![k]}`).join('; ')}` : 'ok';
}

/** Mac window list -> the stack. Input = the JSON the JXA script prints (front first): an object { windows, displays, front_pid, front_app } (or, as before, just the array of windows). Drops what
 *  cannot receive a click or only draws the system's own surfaces: the window server's own windows (menu bar, cursor), screen-saver levels and above, fully transparent and empty windows.
 *  Each window keeps its layer and process id (the system-overlay rule needs them); the displays and the front application come back as `ctx`. */
export function parseMacWindowStack(raw: string): WindowStack {
  let doc: any; try { doc = JSON.parse(raw); } catch { throw new Error(`unreadable window list: ${String(raw).slice(0, 60)}`); }
  const list: any[] = Array.isArray(doc) ? doc : doc && typeof doc === 'object' && Array.isArray(doc.windows) ? doc.windows : (null as any);
  if (!Array.isArray(list)) throw new Error('unreadable window list');
  const out: WindowStack = [];
  if (!Array.isArray(doc)) {
    const displays: StackRect[] = (Array.isArray(doc.displays) ? doc.displays : []).map((d: any) => ({ x: Number(d?.x), y: Number(d?.y), w: Number(d?.w), h: Number(d?.h) })).filter((d: StackRect) => [d.x, d.y, d.w, d.h].every(Number.isFinite) && d.w > 0 && d.h > 0);
    const frontPid = Number(doc.front_pid); const frontApp = typeof doc.front_app === 'string' && doc.front_app ? doc.front_app : undefined;
    const ctx: StackContext = { ...(displays.length ? { displays } : {}), ...(Number.isFinite(frontPid) && frontPid > 0 ? { frontPid } : {}), ...(frontApp ? { frontApp } : {}) };
    if (Object.keys(ctx).length) out.ctx = ctx;
  }
  for (const w of list) {
    const x = Number(w.x), y = Number(w.y), ww = Number(w.w), hh = Number(w.h);
    if (![x, y, ww, hh].every(Number.isFinite) || ww <= 0 || hh <= 0) continue;
    if (String(w.app ?? '') === 'Window Server' || Number(w.layer) >= 1000 || (w.alpha !== undefined && Number(w.alpha) <= 0.01)) continue;
    out.push({ id: String(w.id), app: String(w.app ?? ''), ...(Number.isFinite(Number(w.pid)) ? { pid: Number(w.pid) } : {}), ...(typeof w.title === 'string' && w.title ? { title: w.title } : {}), ...(w.layer !== undefined && Number.isFinite(Number(w.layer)) ? { layer: Number(w.layer) } : {}), x, y, w: ww, h: hh });
  }
  return out;
}

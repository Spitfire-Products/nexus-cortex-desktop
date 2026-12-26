// observe.ts — the OBSERVE concern of the desktop tool (0.14): what a desktop looks like, as typed data, and how two looks differ.
// Pure: no process spawning, no screen access, no clock. A backend (macos / x11 / windows) READS the screen and produces these types; the step
// interpreter (program.ts) and, later, a SpacetimeDB module (docs/desktop-world.md) consume them. Nothing here carries pixels: a region is
// referenced by its HASH (a short string); the pixels are fetched separately when somebody needs to look.

/** Accessibility element: path = child indices from the window; x,y,w,h in SCREEN POINTS (macOS) / physical pixels (Windows, see windows-protocol.ts). */
export type AxEl = { p: number[]; r: string; sr?: string; t: string; d: string; v: string; x: number; y: number; w: number; h: number; e: boolean; f?: boolean; n?: number; help?: string; /** the backend's own name for the element (native core: the ref its scan gave) */ ref?: string; /** set when `v` is a cut value: how many characters the whole value has */ vc?: number; /** native core: the states the core sent for the element (disabled, selected, expanded ...) */ st?: string[]; /** native core: the row's own id in the core's tree */ cid?: string };
export type AxTree = { app: string; window: string; els: AxEl[]; /** native core: which window was read, set when more than one matched the request */ pick?: string; /** native core: that window's id */ wid?: string; /** native core: the window that was picked, in the words a result names it */ where?: string; /** native core: the id of the window that was read, as the core names it */ coreId?: string; /** native core: the read was of a sheet, looked in for a label: the id of the window the sheet belongs to */ sheetOf?: string; truncated?: boolean; timed_out?: boolean; ms?: number; events?: number; batched?: number; abatched?: number; batch?: boolean | null; diag?: { children: number; ms: number; attr_ms: Record<string, number> } | null };

// ── 0.6: desktop CONTEXT + EVENTS. A backend's state() is a cheap snapshot (front app/window, every window, running apps, the focused element's
//    role/title + value LENGTH/HASH — never its text); the watcher diffs consecutive snapshots into typed events.
export type DeskWin = { app: string; title: string; sr?: string; cls?: string; id?: string; /** 0.15: owning process id, where the backend reads it (X11: _NET_WM_PID; Windows helper) */ pid?: number; x?: number; y?: number; w?: number; h?: number; /** 0.15: minimised, where the backend knows (Windows helper) */ min?: boolean };
/** 0.15: one window of the window STACK (state-bound actions), in SCREEN units of the backend. `app` is '' where reading it costs a process lookup (X11). */
export type StackWin = { id: string; app: string; pid?: number; title?: string; x: number; y: number; w: number; h: number; min?: boolean;
  /** 0.15.0: the window LEVEL where the platform has one (macOS: kCGWindowLayer; 0 = an ordinary window, 20 = the Dock, 24 / 25 = menu bar and status items, 101 = popup menus). Absent on X11 and Windows. */
  layer?: number };
export type StackRect = { x: number; y: number; w: number; h: number };
/** 0.15.0: what the stack read knows beyond the windows: the displays (same units as the windows) and the frontmost application. */
export type StackContext = { displays?: StackRect[]; frontPid?: number; frontApp?: string };
/** The window stack: the windows front first, and (macOS) the context the read could report. An ordinary array for every caller that only wants the windows. */
export type WindowStack = StackWin[] & { ctx?: StackContext };
export type DeskFocus = { r: string; t: string; n: number | null; h: number; cls?: string } | null;
export type DeskState = { app: string; window: string; windows: DeskWin[]; apps: string[]; focus: DeskFocus; fgCls?: string; partial?: boolean; ms?: number;
  /** 0.15.0: the id of the front window, where the backend reads one (X11: the active window; Windows: the foreground window) */
  frontId?: string;
  /** rc4: set when the backend could not list the windows of one or more apps: `windows` is then NOT the truth (never read it as "nothing is open"); the text says why */
  windows_error?: string };
/** 0.6.1: a LIGHT snapshot (front app only: its windows + focus) folded into the last full one — the other apps keep their last known
 *  windows, so a light tick never reports them as closed; launches/quits/other-app windows surface on the next full tick. */
export function mergeLight(prev: DeskState | null, light: DeskState): DeskState {
  if (!light.partial || !prev) return light;
  const others = prev.windows.filter(w => w.app !== light.app);
  return { ...light, partial: false, windows: [...light.windows, ...others], apps: prev.apps.includes(light.app) || !light.app ? prev.apps : [...prev.apps, light.app] };
}
export type DeskEvent = { type: string; src: string; app?: string; title?: string; from?: string; to?: string; role?: string; chars?: number | null; dialog?: boolean; path?: string; note?: string };
export const isDialogWin = (w: DeskWin) => /AXDialog|AXSystemDialog|AXSheet/.test(w.sr ?? '') || w.cls === '#32770';
const winKey = (w: DeskWin) => w.id ?? `${w.app}\u0000${w.title}`;
export function diffState(prev: DeskState | null, next: DeskState, src: string): DeskEvent[] {
  const ev: DeskEvent[] = [];
  if (!prev) return ev;
  const pa = new Set(prev.apps), na = new Set(next.apps);
  for (const a of next.apps) if (!pa.has(a)) ev.push({ type: 'app_launched', src, app: a });
  for (const a of prev.apps) if (!na.has(a)) ev.push({ type: 'app_quit', src, app: a });
  const pk = new Map(prev.windows.map(w => [winKey(w), w] as const)), nk = new Map(next.windows.map(w => [winKey(w), w] as const));
  // same window id, new title (X11 / Windows: windows carry an id)
  for (const w of next.windows) { const p = w.id ? pk.get(winKey(w)) : undefined; if (p && p.title !== w.title) ev.push({ type: 'window_retitled', src, app: w.app, from: p.title, to: w.title }); }
  const closed = prev.windows.filter(w => !nk.has(winKey(w))), opened = next.windows.filter(w => !pk.has(winKey(w)));
  // macOS windows have no id: a close + open in the same app with the same non-zero geometry in one tick = a retitle
  for (const o of [...opened]) {
    const i = closed.findIndex(c => c.app === o.app && (c.w ?? 0) > 0 && c.x === o.x && c.y === o.y && c.w === o.w && c.h === o.h);
    if (i >= 0) { ev.push({ type: 'window_retitled', src, app: o.app, from: closed[i].title, to: o.title }); closed.splice(i, 1); opened.splice(opened.indexOf(o), 1); }
  }
  for (const w of opened) ev.push({ type: 'window_opened', src, app: w.app, title: w.title, ...(isDialogWin(w) ? { dialog: true } : {}) });
  for (const w of closed) ev.push({ type: 'window_closed', src, app: w.app, title: w.title });
  if (prev.app !== next.app) ev.push({ type: 'app_activated', src, app: next.app, from: prev.app, title: next.window });
  else if (prev.window !== next.window && !ev.some(e => e.type === 'window_retitled' && e.from === prev.window && e.to === next.window))
    ev.push({ type: 'window_focused', src, app: next.app, title: next.window, from: prev.window });
  const pf = prev.focus, nf = next.focus;
  if (nf && (!pf || pf.r !== nf.r || pf.t !== nf.t || pf.cls !== nf.cls)) ev.push({ type: 'focus_changed', src, app: next.app, role: nf.r, title: nf.t, chars: nf.n });
  else if (nf && pf && nf.h !== pf.h) ev.push({ type: 'value_changed', src, app: next.app, role: nf.r, title: nf.t, chars: nf.n });
  return ev;
}

// ── 0.14: the typed snapshot a self-hosted database would hold for ONE desktop (docs/desktop-world.md). It is a superset of DeskState:
//    adds the cursor, open dialogs, the hashes of named screen regions and a "blocked" state (nobody can act: secure desktop, locked session).
export type Pt = { x: number; y: number };
export type Region = [number, number, number, number];            // x1, y1, x2, y2 in SCREENSHOT pixels (the coordinate space the tool reports)
export type DialogInfo = { app: string; title: string; kind: 'dialog' | 'permission' | 'authentication' | 'secure_desktop'; text?: string };
export type BlockedState = { kind: 'secure_desktop' | 'locked_session' | 'permission_dialog' | 'stopped' | 'leased'; note: string };
export interface DesktopState {
  desktop_id: string;                                              // stable name of this desktop (a host name, a VM name)
  seq: number;                                                     // increases with every snapshot the observer publishes
  ts_ms: number;
  platform: 'macos' | 'x11' | 'windows' | string;
  screen: { width: number; height: number; scale: number };       // screenshot size + points-per-screenshot-pixel
  cursor: Pt | null;                                               // screenshot pixels
  front: { app: string; window: string };
  windows: DeskWin[];
  dialogs: DialogInfo[];
  /** region id ("full", "r:10,20,300,200") -> hash. Pixels are NEVER stored; a consumer that wants to look fetches a frame. */
  region_hashes: Record<string, string>;
  blocked?: BlockedState;
}
export interface StateDelta {
  from_seq: number; to_seq: number;
  front_changed?: { from: { app: string; window: string }; to: { app: string; window: string } };
  windows_opened: DeskWin[]; windows_closed: DeskWin[]; windows_retitled: Array<{ id?: string; from: string; to: string }>;
  dialogs_opened: DialogInfo[]; dialogs_closed: DialogInfo[];
  cursor_moved?: { from: Pt | null; to: Pt | null };
  regions_changed: string[];                                       // ids of region_hashes whose hash differs
  blocked_changed?: { from?: BlockedState; to?: BlockedState };
  empty: boolean;
}
export const regionId = (r?: Region | null) => (r ? `r:${r.map(n => Math.round(n)).join(',')}` : 'full');
const dkey = (d: DialogInfo) => `${d.app}\u0000${d.title}\u0000${d.kind}`;
/** What changed between two snapshots of the same desktop. Pure; the interpreter and a database reducer use the same function. */
export function stateDelta(prev: DesktopState, next: DesktopState): StateDelta {
  const pk = new Map(prev.windows.map(w => [winKey(w), w] as const)), nk = new Map(next.windows.map(w => [winKey(w), w] as const));
  const retitled: StateDelta['windows_retitled'] = [];
  for (const w of next.windows) { const p = w.id ? pk.get(winKey(w)) : undefined; if (p && p.title !== w.title) retitled.push({ id: w.id, from: p.title, to: w.title }); }
  const pd = new Map(prev.dialogs.map(d => [dkey(d), d] as const)), nd = new Map(next.dialogs.map(d => [dkey(d), d] as const));
  const regions = [...new Set([...Object.keys(prev.region_hashes), ...Object.keys(next.region_hashes)])].filter(k => prev.region_hashes[k] !== next.region_hashes[k]);
  const d: StateDelta = {
    from_seq: prev.seq, to_seq: next.seq,
    windows_opened: next.windows.filter(w => !pk.has(winKey(w))), windows_closed: prev.windows.filter(w => !nk.has(winKey(w))), windows_retitled: retitled,
    dialogs_opened: next.dialogs.filter(x => !pd.has(dkey(x))), dialogs_closed: prev.dialogs.filter(x => !nd.has(dkey(x))),
    regions_changed: regions, empty: false,
  };
  if (prev.front.app !== next.front.app || prev.front.window !== next.front.window) d.front_changed = { from: prev.front, to: next.front };
  const pc = prev.cursor, nc = next.cursor;
  if ((pc?.x ?? null) !== (nc?.x ?? null) || (pc?.y ?? null) !== (nc?.y ?? null)) d.cursor_moved = { from: pc, to: nc };
  if (JSON.stringify(prev.blocked ?? null) !== JSON.stringify(next.blocked ?? null)) d.blocked_changed = { from: prev.blocked, to: next.blocked };
  d.empty = !d.front_changed && !d.cursor_moved && !d.blocked_changed && !d.windows_opened.length && !d.windows_closed.length && !d.windows_retitled.length
    && !d.dialogs_opened.length && !d.dialogs_closed.length && !d.regions_changed.length;
  return d;
}
/** Build a DesktopState from what the existing backends give (state() + cursor + a hash). Used by the observer in desktop.ts and by tests. */
export function toDesktopState(o: { desktop_id: string; seq: number; ts_ms: number; platform: string; screen: DesktopState['screen']; cursor: Pt | null; state?: DeskState | null;
  dialogs?: DialogInfo[]; hashes?: Record<string, string>; blocked?: BlockedState }): DesktopState {
  return { desktop_id: o.desktop_id, seq: o.seq, ts_ms: o.ts_ms, platform: o.platform, screen: o.screen, cursor: o.cursor,
    front: { app: o.state?.app ?? '', window: o.state?.window ?? '' }, windows: o.state?.windows ?? [], dialogs: o.dialogs ?? [], region_hashes: o.hashes ?? {},
    ...(o.blocked ? { blocked: o.blocked } : {}) };
}

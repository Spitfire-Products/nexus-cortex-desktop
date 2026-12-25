// backend.ts — the one interface every platform backend implements (macOS, X11, Windows), plus the capability table the tests assert.
// A backend READS and DRIVES one desktop; it knows nothing about leases, failsafe, the stop file, the allow-list policy, audit or the step
// interpreter — desktop.ts wraps it with those, identically for every backend (so no backend can skip a safety check).
import type { AxEl, AxTree, DeskState, Pt, Region, StackWin, WindowStack } from './observe.js';
import type { SysDialog } from './permissions.js';

export type Corner = 'tl' | 'tr' | 'bl' | 'br';
/** 0.2.6 (field: typing into a Parallels Windows guest dropped/mangled characters): `paste` = clipboard + paste key (clipboard restored);
 *  `charDelayMs` = one character at a time with a pause. */
export type TypeOpts = { via?: 'keys' | 'paste'; charDelayMs?: number; pasteKey?: string };
export type { Pt, AxEl, AxTree, StackWin, WindowStack };
export type PixelRegion = [number, number, number, number];   // x1, y1, x2, y2 in SCREEN units of the backend (points on macOS/X11, physical pixels on Windows)

export interface DesktopBackend {
  name: string;
  size(): Promise<{ w: number; h: number }>;                       // screen size in input units
  capture(w: number, h: number, region?: PixelRegion): Promise<Buffer>;   // PNG at w×h (region in input units)
  /** 0.14: a CHEAP fingerprint of the screen (or a region, input units): no PNG encode, no resize. Equal hashes = identical pixels. Absent = the tool falls back to capture(64,40). */
  hash?(region?: PixelRegion, opts?: { maxPts?: [number, number]; center?: Pt }): Promise<string>;
  /** rc2: the front window's frame in screen units [x1,y1,x2,y2] (null = unknown). The adaptive settle hashes this region, not the whole screen: other windows repainting must not keep it from converging. */
  frontFrame?(): Promise<[number, number, number, number] | null>;
  /** 0.14: a cheap id of the front window (X11: the window id) — folded into settle_until_change next to the pixel hash. Absent = pixels only. */
  frontSig?(): Promise<string>;
  move(p: Pt): Promise<void>;
  click(p: Pt, button: 'left' | 'right' | 'middle', count: number): Promise<void>;
  drag(a: Pt, b: Pt): Promise<void>;
  scroll(p: Pt, dir: 'up' | 'down' | 'left' | 'right', amount: number): Promise<void>;
  type(text: string, opts?: TypeOpts): Promise<void>;
  key(combo: string): Promise<void>;
  cursor(): Promise<Pt>;
  launch(app: string): Promise<void>;
  windows(): Promise<string>;
  /** 0.13: `opts.title` = a window-title substring inside the app named by `target` (iTerm2 / Terminal windows share one process: the title picks the window).
   *  May return a note for the caller about something it had to do (Windows: the window was hidden and was shown again). */
  focus(target: string, opts?: { title?: string }): Promise<string | void>;
  /** 0.13: system permission / authentication dialogs on screen right now (macOS: windows owned by the TCC / authentication processes; X11 fixtures simulate; Windows: UAC secure desktop). Never answers them. */
  systemDialogs?(): Promise<SysDialog[]>;
  /** 0.12.2 (macOS): bring an app to the front by APPLICATION name (`tell application "<name>" to activate`) — focus_window's second attempt. */
  activateApp?(name: string): Promise<void>;
  /** Screen corners the OS has bound to an action (macOS Hot Corners) — the failsafe must not use them. */
  hotCorners?(): Promise<Corner[]>;
  /** Can this process post input / capture other windows? (macOS TCC; undefined = not applicable) */
  permissions?(): Promise<{ accessibility?: boolean; screen_recording?: boolean }>;
  /** Name of the frontmost app (macOS) — lets a caller detect focus theft after a click (0.2.8). */
  frontApp?(): Promise<string>;
  /** 0.3 (macOS): the front (or named) app's menus with their shortcuts, and invoking a menu item by path — via Accessibility. */
  menuList?(app?: string, top?: string, includeRecent?: boolean): Promise<string>;
  menuInvoke?(path: string[], app?: string): Promise<string>;
  /** 0.3 (macOS): App Shortcuts = NSUserKeyEquivalents in the app's defaults domain (what System Preferences → Keyboard → App Shortcuts writes). */
  shortcutSet?(app: string, title: string, equiv: string): Promise<string>;
  shortcutList?(app: string): Promise<Record<string, string>>;
  shortcutRemove?(app: string, title: string): Promise<string>;
  /** 0.4 (macOS) / 0.14 (Windows UI Automation): the accessibility element tree of an app's window — nexus-sense scan/grab parity for native apps. */
  axScan?(o: { app?: string; window?: string | number; /* a number (native core only) = one of several matching windows */ how?: string; /* native core: the verbs surface that asks */ max?: number; depth?: number; budget_ms?: number; /* native core only: read exactly this window */ id?: string }): Promise<AxTree>;
  /** native core only: focus one of several windows of an application by its number in the list the client holds (the same list and checks as axScan's `window: <number>`). Returns what was focused. */
  focusListed?(q: { app?: string; window: number }): Promise<string>;
  /** `insert` (text at the caret, nothing cleared) is the native core backend's only; the tool never asks another backend for it. */
  axAct?(o: { app: string; window: string; path: number[]; act: 'press' | 'set' | 'insert' | 'get'; value?: string }): Promise<AxEl & { ok: boolean; note?: string }>;
  /** 0.6: a cheap snapshot for desktop context + the event watcher (front app/window, windows, apps, focused element role/title/value length+hash). */
  state?(o?: { full?: boolean; timeoutMs?: number }): Promise<DeskState>;
  /** rc2: close one window WITHOUT saving (cleanup ledger). X11: WM_DELETE then destroy; macOS: the close button, then Delete / Don't Save on a save sheet; Windows: WM_CLOSE. */
  closeWindow?(w: { id?: string; app?: string; title?: string }): Promise<void>;
  /** 0.14: release any long-lived resource (the Windows helper process). */
  close?(): Promise<void>;
  /** 0.15 (state-bound actions): the visible top-level windows in STACKING order, FRONT first, with id, owner application and frame (screen units). One cheap read; it never moves the
   *  pointer. `pidFor` = ids whose process id is also wanted (X11 reads it per window, so only the owner's is asked for). Absent = the backend cannot say which window is on top. */
  windowStack?(o?: { pidFor?: string[] }): Promise<WindowStack>;
  /** 0.14 (Windows): the "is anything stopping input right now" read: locked session, secure desktop, disconnected RDP. null = nothing known. */
  blocked?(): Promise<{ kind: 'secure_desktop' | 'locked_session' | 'disconnected_session'; note: string } | null>;
}

// ── capability table: what each backend can do. 'yes' = implemented and exercised; 'untested' = implemented, never run on the real OS; 'no' = not available.
export type Cap = 'yes' | 'untested' | 'no';
export const CAPABILITIES = ['capture', 'cheap_hash', 'front_sig', 'input_mouse', 'input_keys', 'type_unicode', 'paste', 'scroll', 'drag', 'windows_list', 'window_focus', 'state_snapshot', 'element_scan', 'element_press', 'element_set_value', 'menu_by_name', 'region_capture', 'system_dialog_detect', 'dpi_aware', 'window_stack'] as const;
export type Capability = typeof CAPABILITIES[number];
export const CAPABILITY_TABLE: Record<'macos' | 'x11' | 'windows', Record<Capability, Cap>> = {
  x11:     { capture: 'yes', cheap_hash: 'yes', front_sig: 'yes', input_mouse: 'yes', input_keys: 'yes', type_unicode: 'yes', paste: 'no', scroll: 'yes', drag: 'yes', windows_list: 'yes', window_focus: 'yes', state_snapshot: 'yes', element_scan: 'no', element_press: 'no', element_set_value: 'no', menu_by_name: 'no', region_capture: 'yes', system_dialog_detect: 'no', dpi_aware: 'no', window_stack: 'yes' },
  macos:   { capture: 'yes', cheap_hash: 'untested', front_sig: 'no', input_mouse: 'yes', input_keys: 'yes', type_unicode: 'yes', paste: 'yes', scroll: 'yes', drag: 'yes', windows_list: 'yes', window_focus: 'yes', state_snapshot: 'yes', element_scan: 'yes', element_press: 'yes', element_set_value: 'yes', menu_by_name: 'yes', region_capture: 'yes', system_dialog_detect: 'yes', dpi_aware: 'yes', window_stack: 'untested' },
  // Windows: 'yes' = a field-kit check of it passed, tested on hosted Windows Server 2022 / 2025 runners (elevated console session, 1920x1080), test/field-windows.mjs. NOT covered there: a normal
  // (non-elevated) user session, Windows 10 / 11, more than one monitor, display scaling above 100 %. Still 'untested': the blocked paths (an elevated front window / UIPI, the UAC / secure desktop, a locked session:
  // system_dialog_detect) and what no check exercises (front_sig, scroll, drag, window_stack). A row changes only from a field run.
  windows: { capture: 'yes', cheap_hash: 'yes', front_sig: 'untested', input_mouse: 'yes', input_keys: 'yes', type_unicode: 'yes', paste: 'yes', scroll: 'untested', drag: 'untested', windows_list: 'yes', window_focus: 'yes', state_snapshot: 'yes', element_scan: 'yes', element_press: 'yes', element_set_value: 'yes', menu_by_name: 'no', region_capture: 'yes', system_dialog_detect: 'untested', dpi_aware: 'yes', window_stack: 'untested' },
};
export type { Region };

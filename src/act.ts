// act.ts — the ACT concern of the desktop tool (0.14): what a caller asks a desktop to DO, as typed data with an id and a result.
// Pure. The same request shape is what a database table `input_request` would hold (docs/desktop-world.md); the host-side executor (desktop.ts,
// the safety wrapper: lease, failsafe, stop file, allow-list, audit) turns one request into backend calls and answers with an InputResult.

/** What an input is aimed at: a ref from the last scan (e12 / g3 / w7), a point in SCREENSHOT pixels, or an element named by role + label. */
export type Target =
  | { ref: string }
  | { x: number; y: number }
  | { role?: string; label: string }
  | { here: true };                                   // wherever the cursor is now

export type InputRequest =
  | { id: string; kind: 'click'; target: Target; button: 'left' | 'right' | 'middle'; count: 1 | 2 | 3 }
  | { id: string; kind: 'key'; combo: string }
  | { id: string; kind: 'type'; text: string; via?: 'keys' | 'paste'; charDelayMs?: number; pressEnter?: boolean }
  | { id: string; kind: 'set_value'; target: Target; text: string; insert?: boolean; /** a script line's own app= / window= */ named?: { app?: string; window?: string } }
  | { id: string; kind: 'press'; target: Target; named?: { app?: string; window?: string } }
  | { id: string; kind: 'scroll'; target?: Target; direction: 'up' | 'down' | 'left' | 'right'; amount: number }
  | { id: string; kind: 'drag'; from: Target; to: Target }
  | { id: string; kind: 'focus'; window: string; title?: string };

export type InputKind = InputRequest['kind'];
export type InputResult = { id: string; ok: boolean; ms: number; message?: string; error?: string; err_class?: string };

/** A program step that is a host-side verb with no InputRequest form yet (menu, hotkey, launch, fill, zoom ...): carried as the legacy action arguments. */
export type AppRequest = { id: string; kind: 'app'; args: Record<string, unknown> };

const isPair = (c: unknown): c is [number, number] => Array.isArray(c) && c.length === 2 && c.every(Number.isFinite);
const point = (c: unknown): Target | undefined => (isPair(c) ? { x: c[0], y: c[1] } : undefined);

/** Legacy action arguments ({action:'left_click', coordinate}) -> an InputRequest, or an AppRequest when the verb has no typed form. */
export function toRequest(id: string, a: Record<string, any>): InputRequest | AppRequest {
  const tgt = (): Target => (a.ref ? { ref: String(a.ref) } : point(a.coordinate) ?? (a.label ? { role: a.role, label: String(a.label) } : { here: true }));
  switch (a.action) {
    case 'left_click': case 'right_click': case 'middle_click': case 'double_click': case 'triple_click':
      return { id, kind: 'click', target: tgt(),
        button: a.action === 'right_click' ? 'right' : a.action === 'middle_click' ? 'middle' : 'left', count: a.action === 'double_click' ? 2 : a.action === 'triple_click' ? 3 : 1 };
    case 'key': return { id, kind: 'key', combo: String(a.text ?? '') };
    case 'type': return { id, kind: 'type', text: String(a.text ?? ''), ...(a.type_via ? { via: a.type_via } : {}), ...(a.char_delay_ms != null ? { charDelayMs: Number(a.char_delay_ms) } : {}), ...(a.press_enter ? { pressEnter: true } : {}) };
    case 'set_value': return { id, kind: 'set_value', target: tgt(), text: String(a.text ?? ''), ...(a.insert === true ? { insert: true } : {}), ...(a.named ? { named: a.named } : {}) };
    case 'press': return { id, kind: 'press', target: tgt(), ...(a.named ? { named: a.named } : {}) };
    case 'scroll': return { id, kind: 'scroll', ...(a.coordinate ? { target: point(a.coordinate) } : {}), direction: a.scroll_direction ?? 'down', amount: a.scroll_amount ?? 3 };
    case 'left_click_drag': return { id, kind: 'drag', from: point(a.start_coordinate) ?? { here: true }, to: point(a.coordinate) ?? { here: true } };
    case 'focus_window': return { id, kind: 'focus', window: String(a.window ?? a.app ?? ''), ...(a.title ? { title: String(a.title) } : {}) };
  }
  return { id, kind: 'app', args: { ...a } };
}

/** An InputRequest / AppRequest -> the legacy action arguments the host executor understands (the inverse of toRequest). */
export function fromRequest(r: InputRequest | AppRequest): Record<string, any> {
  const t = (x: Target | undefined) => (!x || 'here' in x ? {} : 'ref' in x ? { ref: x.ref } : 'x' in x ? { coordinate: [x.x, x.y] } : { role: x.role, label: x.label });
  switch (r.kind) {
    case 'click': return { action: r.count === 2 ? 'double_click' : r.count === 3 ? 'triple_click' : r.button === 'right' ? 'right_click' : r.button === 'middle' ? 'middle_click' : 'left_click', ...t(r.target) };
    case 'key': return { action: 'key', text: r.combo };
    case 'type': return { action: 'type', text: r.text, ...(r.via ? { type_via: r.via } : {}), ...(r.charDelayMs != null ? { char_delay_ms: r.charDelayMs } : {}), ...(r.pressEnter ? { press_enter: true } : {}) };
    case 'set_value': return { action: 'set_value', text: r.text, ...t(r.target), ...(r.insert ? { insert: true } : {}), ...(r.named ? { _named: r.named } : {}) };
    case 'press': return { action: 'press', ...t(r.target), ...(r.named ? { _named: r.named } : {}) };
    case 'scroll': return { action: 'scroll', scroll_direction: r.direction, scroll_amount: r.amount, ...t(r.target) };
    case 'drag': { const f = t(r.from) as any, to = t(r.to) as any; return { action: 'left_click_drag', start_coordinate: f.coordinate, coordinate: to.coordinate }; }
    case 'focus': return { action: 'focus_window', window: r.window, ...(r.title ? { title: r.title } : {}) };
    case 'app': return { ...r.args };
  }
}
export const isTyped = (r: InputRequest | AppRequest): r is InputRequest => r.kind !== 'app';

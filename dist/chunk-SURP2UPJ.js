// src/act.ts
var isPair = (c) => Array.isArray(c) && c.length === 2 && c.every(Number.isFinite);
var point = (c) => isPair(c) ? { x: c[0], y: c[1] } : void 0;
function toRequest(id, a) {
  const tgt = () => a.ref ? { ref: String(a.ref) } : point(a.coordinate) ?? (a.label ? { role: a.role, label: String(a.label) } : { here: true });
  switch (a.action) {
    case "left_click":
    case "right_click":
    case "middle_click":
    case "double_click":
    case "triple_click":
      return {
        id,
        kind: "click",
        target: tgt(),
        button: a.action === "right_click" ? "right" : a.action === "middle_click" ? "middle" : "left",
        count: a.action === "double_click" ? 2 : a.action === "triple_click" ? 3 : 1
      };
    case "key":
      return { id, kind: "key", combo: String(a.text ?? "") };
    case "type":
      return { id, kind: "type", text: String(a.text ?? ""), ...a.type_via ? { via: a.type_via } : {}, ...a.char_delay_ms != null ? { charDelayMs: Number(a.char_delay_ms) } : {}, ...a.press_enter ? { pressEnter: true } : {} };
    case "set_value":
      return { id, kind: "set_value", target: tgt(), text: String(a.text ?? ""), ...a.insert === true ? { insert: true } : {}, ...a.named ? { named: a.named } : {} };
    case "press":
      return { id, kind: "press", target: tgt(), ...a.named ? { named: a.named } : {} };
    case "scroll":
      return { id, kind: "scroll", ...a.coordinate ? { target: point(a.coordinate) } : {}, direction: a.scroll_direction ?? "down", amount: a.scroll_amount ?? 3 };
    case "left_click_drag":
      return { id, kind: "drag", from: point(a.start_coordinate) ?? { here: true }, to: point(a.coordinate) ?? { here: true } };
    case "focus_window":
      return { id, kind: "focus", window: String(a.window ?? a.app ?? ""), ...a.title ? { title: String(a.title) } : {} };
  }
  return { id, kind: "app", args: { ...a } };
}
function fromRequest(r) {
  const t = (x) => !x || "here" in x ? {} : "ref" in x ? { ref: x.ref } : "x" in x ? { coordinate: [x.x, x.y] } : { role: x.role, label: x.label };
  switch (r.kind) {
    case "click":
      return { action: r.count === 2 ? "double_click" : r.count === 3 ? "triple_click" : r.button === "right" ? "right_click" : r.button === "middle" ? "middle_click" : "left_click", ...t(r.target) };
    case "key":
      return { action: "key", text: r.combo };
    case "type":
      return { action: "type", text: r.text, ...r.via ? { type_via: r.via } : {}, ...r.charDelayMs != null ? { char_delay_ms: r.charDelayMs } : {}, ...r.pressEnter ? { press_enter: true } : {} };
    case "set_value":
      return { action: "set_value", text: r.text, ...t(r.target), ...r.insert ? { insert: true } : {}, ...r.named ? { _named: r.named } : {} };
    case "press":
      return { action: "press", ...t(r.target), ...r.named ? { _named: r.named } : {} };
    case "scroll":
      return { action: "scroll", scroll_direction: r.direction, scroll_amount: r.amount, ...t(r.target) };
    case "drag": {
      const f = t(r.from), to = t(r.to);
      return { action: "left_click_drag", start_coordinate: f.coordinate, coordinate: to.coordinate };
    }
    case "focus":
      return { action: "focus_window", window: r.window, ...r.title ? { title: r.title } : {} };
    case "app":
      return { ...r.args };
  }
}
var isTyped = (r) => r.kind !== "app";

export {
  toRequest,
  fromRequest,
  isTyped
};
//# sourceMappingURL=chunk-SURP2UPJ.js.map

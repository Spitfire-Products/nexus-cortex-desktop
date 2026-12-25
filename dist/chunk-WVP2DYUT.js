// src/observe.ts
function mergeLight(prev, light) {
  if (!light.partial || !prev) return light;
  const others = prev.windows.filter((w) => w.app !== light.app);
  return { ...light, partial: false, windows: [...light.windows, ...others], apps: prev.apps.includes(light.app) || !light.app ? prev.apps : [...prev.apps, light.app] };
}
var isDialogWin = (w) => /AXDialog|AXSystemDialog|AXSheet/.test(w.sr ?? "") || w.cls === "#32770";
var winKey = (w) => w.id ?? `${w.app}\0${w.title}`;
function diffState(prev, next, src) {
  const ev = [];
  if (!prev) return ev;
  const pa = new Set(prev.apps), na = new Set(next.apps);
  for (const a of next.apps) if (!pa.has(a)) ev.push({ type: "app_launched", src, app: a });
  for (const a of prev.apps) if (!na.has(a)) ev.push({ type: "app_quit", src, app: a });
  const pk = new Map(prev.windows.map((w) => [winKey(w), w])), nk = new Map(next.windows.map((w) => [winKey(w), w]));
  for (const w of next.windows) {
    const p = w.id ? pk.get(winKey(w)) : void 0;
    if (p && p.title !== w.title) ev.push({ type: "window_retitled", src, app: w.app, from: p.title, to: w.title });
  }
  const closed = prev.windows.filter((w) => !nk.has(winKey(w))), opened = next.windows.filter((w) => !pk.has(winKey(w)));
  for (const o of [...opened]) {
    const i = closed.findIndex((c) => c.app === o.app && (c.w ?? 0) > 0 && c.x === o.x && c.y === o.y && c.w === o.w && c.h === o.h);
    if (i >= 0) {
      ev.push({ type: "window_retitled", src, app: o.app, from: closed[i].title, to: o.title });
      closed.splice(i, 1);
      opened.splice(opened.indexOf(o), 1);
    }
  }
  for (const w of opened) ev.push({ type: "window_opened", src, app: w.app, title: w.title, ...isDialogWin(w) ? { dialog: true } : {} });
  for (const w of closed) ev.push({ type: "window_closed", src, app: w.app, title: w.title });
  if (prev.app !== next.app) ev.push({ type: "app_activated", src, app: next.app, from: prev.app, title: next.window });
  else if (prev.window !== next.window && !ev.some((e) => e.type === "window_retitled" && e.from === prev.window && e.to === next.window))
    ev.push({ type: "window_focused", src, app: next.app, title: next.window, from: prev.window });
  const pf = prev.focus, nf = next.focus;
  if (nf && (!pf || pf.r !== nf.r || pf.t !== nf.t || pf.cls !== nf.cls)) ev.push({ type: "focus_changed", src, app: next.app, role: nf.r, title: nf.t, chars: nf.n });
  else if (nf && pf && nf.h !== pf.h) ev.push({ type: "value_changed", src, app: next.app, role: nf.r, title: nf.t, chars: nf.n });
  return ev;
}
var regionId = (r) => r ? `r:${r.map((n) => Math.round(n)).join(",")}` : "full";
var dkey = (d) => `${d.app}\0${d.title}\0${d.kind}`;
function stateDelta(prev, next) {
  const pk = new Map(prev.windows.map((w) => [winKey(w), w])), nk = new Map(next.windows.map((w) => [winKey(w), w]));
  const retitled = [];
  for (const w of next.windows) {
    const p = w.id ? pk.get(winKey(w)) : void 0;
    if (p && p.title !== w.title) retitled.push({ id: w.id, from: p.title, to: w.title });
  }
  const pd = new Map(prev.dialogs.map((d2) => [dkey(d2), d2])), nd = new Map(next.dialogs.map((d2) => [dkey(d2), d2]));
  const regions = [.../* @__PURE__ */ new Set([...Object.keys(prev.region_hashes), ...Object.keys(next.region_hashes)])].filter((k) => prev.region_hashes[k] !== next.region_hashes[k]);
  const d = {
    from_seq: prev.seq,
    to_seq: next.seq,
    windows_opened: next.windows.filter((w) => !pk.has(winKey(w))),
    windows_closed: prev.windows.filter((w) => !nk.has(winKey(w))),
    windows_retitled: retitled,
    dialogs_opened: next.dialogs.filter((x) => !pd.has(dkey(x))),
    dialogs_closed: prev.dialogs.filter((x) => !nd.has(dkey(x))),
    regions_changed: regions,
    empty: false
  };
  if (prev.front.app !== next.front.app || prev.front.window !== next.front.window) d.front_changed = { from: prev.front, to: next.front };
  const pc = prev.cursor, nc = next.cursor;
  if ((pc?.x ?? null) !== (nc?.x ?? null) || (pc?.y ?? null) !== (nc?.y ?? null)) d.cursor_moved = { from: pc, to: nc };
  if (JSON.stringify(prev.blocked ?? null) !== JSON.stringify(next.blocked ?? null)) d.blocked_changed = { from: prev.blocked, to: next.blocked };
  d.empty = !d.front_changed && !d.cursor_moved && !d.blocked_changed && !d.windows_opened.length && !d.windows_closed.length && !d.windows_retitled.length && !d.dialogs_opened.length && !d.dialogs_closed.length && !d.regions_changed.length;
  return d;
}
function toDesktopState(o) {
  return {
    desktop_id: o.desktop_id,
    seq: o.seq,
    ts_ms: o.ts_ms,
    platform: o.platform,
    screen: o.screen,
    cursor: o.cursor,
    front: { app: o.state?.app ?? "", window: o.state?.window ?? "" },
    windows: o.state?.windows ?? [],
    dialogs: o.dialogs ?? [],
    region_hashes: o.hashes ?? {},
    ...o.blocked ? { blocked: o.blocked } : {}
  };
}

export {
  mergeLight,
  isDialogWin,
  diffState,
  regionId,
  stateDelta,
  toDesktopState
};
//# sourceMappingURL=chunk-WVP2DYUT.js.map

// src/preflight.ts
import { createHash } from "node:crypto";
var BOUNDS_TOLERANCE_PX = 2;
function preflightEnabled(env = process.env, opt) {
  if (typeof opt === "boolean") return opt;
  return !/^(0|off|false|no)$/i.test((env.NEXUS_DESKTOP_PREFLIGHT ?? "").trim());
}
var titleHash = (s) => createHash("sha1").update(String(s ?? "")).digest("hex").slice(0, 8);
var normApp = (s) => String(s ?? "").toLowerCase().replace(/\.(app|exe)$/, "").trim();
var appMatches = (a, b) => {
  const x = normApp(a), y = normApp(b);
  if (!x || !y) return false;
  return x === y || Math.min(x.length, y.length) >= 3 && (x.includes(y) || y.includes(x));
};
function stackToPx(stack, f) {
  const r = (n) => Math.round(n / f);
  return stack.map((w) => ({ ...w, x: r(w.x), y: r(w.y), w: r(w.w), h: r(w.h) }));
}
function stackCtxToPx(ctx, f) {
  if (!ctx) return void 0;
  const r = (n) => Math.round(n / f);
  return { ...ctx, ...ctx.displays ? { displays: ctx.displays.map((d) => ({ x: r(d.x), y: r(d.y), w: r(d.w), h: r(d.h) })) } : {} };
}
var contains = (w, x, y) => x >= w.x && x < w.x + w.w && y >= w.y && y < w.y + w.h;
var visible = (w) => !w.min && w.w > 0 && w.h > 0;
var MIN_ORDINARY_PX = 40;
var MIN_DOCUMENT_W = 200;
var MIN_DOCUMENT_H = 120;
function chooseRealWindow(base, main) {
  const layered = (w) => w.layer !== void 0;
  const skipped = [];
  if (!base.some(layered)) return { ordered: base, why: base.length === 1 ? "only" : "unfiltered", skipped };
  const thin = (w) => layered(w) && (w.w < MIN_ORDINARY_PX || w.h < MIN_ORDINARY_PX);
  const dot = (w) => layered(w) && w.w < MIN_ORDINARY_PX && w.h < MIN_ORDINARY_PX;
  const list = base.filter((w) => !thin(w));
  if (!list.length) {
    for (const w of base) if (dot(w)) skipped.push({ win: w, why: "tiny" });
    return { ordered: base.filter((w) => !dot(w)), why: "only", skipped };
  }
  for (const w of base) if (thin(w)) skipped.push({ win: w, why: "tiny" });
  const bubble = (w) => layered(w) && !w.title && (w.w < MIN_DOCUMENT_W || w.h < MIN_DOCUMENT_H);
  const anyTitled = list.some((w) => w.title);
  const docs = list.filter((w) => !bubble(w));
  let ordered;
  let why;
  if (docs.length) {
    for (const w of list) if (bubble(w)) skipped.push({ win: w, why: "bubble-sized" });
    ordered = docs;
    why = anyTitled && ordered[0].title ? "titled" : "document-sized";
  } else {
    ordered = list.map((w, i) => ({ w, i })).sort((p, q) => q.w.w * q.w.h - p.w.w * p.w.h || p.i - q.i).map((x) => x.w);
    why = "largest";
  }
  const mt = typeof main?.title === "string" ? main.title : "";
  if (mt) {
    const hit = ordered.filter((w) => layered(w) && w.title === mt);
    if (hit.length === 1) {
      ordered = [hit[0], ...ordered.filter((w) => w !== hit[0])];
      why = "main-window";
    }
  }
  if (ordered.length === 1 && why !== "main-window" && !skipped.length) why = "only";
  return { ordered, why, skipped };
}
function ordinaryOf(stack, belongs, layer0Only, main) {
  return explainOrdinary(stack, belongs, layer0Only, main).ordered;
}
function explainOrdinary(stack, belongs, layer0Only, main) {
  const all = stack.filter((w) => visible(w) && belongs(w));
  const l0 = all.filter((w) => (w.layer ?? 0) === 0);
  const base = l0.length || layer0Only ? l0 : all;
  return { ...chooseRealWindow(base, main), candidates: base };
}
function pickOwner(stackPx, app, windowTitle) {
  const cand = ordinaryOf(stackPx, (w) => appMatches(w.app, app), false);
  const hit = cand.find((w) => w.title && windowTitle && w.title === windowTitle) ?? cand[0];
  return hit ? { id: hit.id, ...hit.pid !== void 0 ? { pid: hit.pid } : {}, app: hit.app, th: titleHash(hit.title ?? windowTitle), x: hit.x, y: hit.y, w: hit.w, h: hit.h } : null;
}
var OVERLAY_SHARE = 0.95;
var area = (r) => Math.max(0, r.w) * Math.max(0, r.h);
var overlap = (a, b) => area({ x: Math.max(a.x, b.x), y: Math.max(a.y, b.y), w: Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h: Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) });
var belongsTo = (w, who) => w.pid !== void 0 && who.pid !== void 0 ? w.pid === who.pid : !!who.app && appMatches(w.app, who.app);
function frontOwner(stackPx, ctx) {
  if (ctx && (ctx.frontPid !== void 0 || ctx.frontApp)) return { ...ctx.frontPid !== void 0 ? { pid: ctx.frontPid } : {}, ...ctx.frontApp ? { app: ctx.frontApp } : {} };
  const w = stackPx.find((x) => visible(x) && (x.layer ?? 0) === 0);
  return w ? { ...w.pid !== void 0 ? { pid: w.pid } : {}, app: w.app } : null;
}
function displaysOf(stackPx, ctx) {
  if (ctx?.displays?.length) return ctx.displays;
  const base = stackPx.filter((w) => visible(w) && (w.layer ?? 0) <= 0);
  if (!base.length) return null;
  const x1 = Math.min(...base.map((w) => w.x)), y1 = Math.min(...base.map((w) => w.y)), x2 = Math.max(...base.map((w) => w.x + w.w)), y2 = Math.max(...base.map((w) => w.y + w.h));
  return [{ x: x1, y: y1, w: x2 - x1, h: y2 - y1 }];
}
function isSystemOverlay(w, owner, stackPx, ctx) {
  if (!(typeof w.layer === "number" && w.layer > 0)) return false;
  const front = frontOwner(stackPx, ctx);
  if (!front) return false;
  if (belongsTo(w, front) || belongsTo(w, owner)) return false;
  const disp = displaysOf(stackPx, ctx);
  if (!disp) return false;
  return disp.some((d) => area(d) > 0 && overlap(w, d) / area(d) >= OVERLAY_SHARE);
}
function pickFront(stack, front) {
  return ordinaryOf(stack, (w) => belongsTo(w, front), true, { title: front.title })[0] ?? null;
}
function explainFront(stack, front) {
  const r = explainOrdinary(stack, (w) => belongsTo(w, front), true, { title: front.title });
  return { pick: r.ordered[0] ?? null, why: r.ordered.length ? r.why : "none", skipped: r.skipped, candidates: r.candidates };
}
var sameAppName = (a, b) => {
  const x = normApp(a), y = normApp(b);
  return !!x && x === y;
};
var KIND = /^([a-z][a-z0-9]{0,7}):(.+)$/;
var idKindOf = (id) => id ? KIND.exec(id)?.[1] : void 0;
var tagId = (kind, raw) => raw !== void 0 && raw !== null && String(raw) !== "" ? `${kind}:${raw}` : void 0;
function idKindFor(backendName, source) {
  if (/^macos/i.test(backendName)) return source === "stack" ? "cg" : "ax";
  if (/^x11/i.test(backendName)) return "x11";
  if (/^windows/i.test(backendName)) return "hwnd";
  return source === "stack" ? "st" : "sn";
}
function compareWindows(a, b) {
  const ka = idKindOf(a.id), kb = idKindOf(b.id);
  if (a.id && b.id && ka && kb && ka === kb) return { same: a.id === b.id, by: "ids" };
  if (!appMatches(a.app, b.app)) return { same: false, by: "title" };
  const ha = a.th ?? (a.title ? titleHash(a.title) : void 0), hb = b.th ?? (b.title ? titleHash(b.title) : void 0);
  return ha === void 0 || hb === void 0 ? { same: true, by: "app" } : { same: ha === hb, by: "title" };
}
var sameWindow = (a, b) => compareWindows(a, b).same;
function evaluatePreflight(b, stackPx, ms, nameOf, notes = [], ctx) {
  const o = b.win;
  const out = { identity: "ok", bounds: "ok", topmost: "ok", ms, ...notes.length ? { notes: [...notes] } : {} };
  const mine = stackPx.find((w) => w.id === o.id);
  if (!mine || o.pid !== void 0 && mine.pid !== void 0 && mine.pid !== o.pid) {
    out.identity = "failed: the window is gone";
    out.bounds = "not_checked: the window is gone";
    out.topmost = "not_checked: the window is gone";
    return { out, refusal: `stale: the window of ${b.ref} is gone; scan again` };
  }
  const dx = Math.max(Math.abs(mine.x - o.x), Math.abs(mine.y - o.y), Math.abs(mine.w - o.w), Math.abs(mine.h - o.h));
  if (dx > BOUNDS_TOLERANCE_PX) {
    out.bounds = `failed: the frame differs by ${dx} px`;
    out.topmost = "not_checked: the window moved";
    return { out, refusal: `stale: the window of ${b.ref} moved or was resized since the scan; scan again` };
  }
  let top;
  const seen = /* @__PURE__ */ new Set();
  for (const w of stackPx) {
    if (!visible(w) || !contains(w, b.x, b.y)) continue;
    if (w.id !== o.id && isSystemOverlay(w, o, stackPx, ctx)) {
      const n = `ignored a full-screen overlay of ${JSON.stringify(w.app || "an application")} at layer ${w.layer}`;
      if (!seen.has(n)) {
        seen.add(n);
        (out.notes ??= []).push(n);
      }
      continue;
    }
    top = w;
    break;
  }
  if (!top) {
    out.topmost = "not_checked: the point is outside every window";
    return { out };
  }
  if (top.id !== o.id) {
    const who = (top.app && top.app !== "?" ? top.app : nameOf?.(top.id)) || "";
    out.topmost = `failed: another window is on top at ${b.x},${b.y}`;
    return { out, refusal: `covered: ${who ? JSON.stringify(who) : "another window"} is on top of ${b.ref} at ${b.x},${b.y}; scan again or bring the window forward` };
  }
  return { out };
}
var notChecked = (reason, ms = 0, notes = []) => ({ identity: `not_checked: ${reason}`, bounds: `not_checked: ${reason}`, topmost: `not_checked: ${reason}`, ms, ...notes.length ? { notes } : {} });
function summarizePreflight(p) {
  if (p?.refusal) return p.refusal;
  if (!p?.out) return "not_run";
  const bad = ["identity", "bounds", "topmost"].filter((k) => p.out[k] !== "ok");
  return bad.length ? `partial: ${bad.map((k) => `${k} ${p.out[k]}`).join("; ")}` : "ok";
}
function parseMacWindowStack(raw) {
  let doc;
  try {
    doc = JSON.parse(raw);
  } catch {
    throw new Error(`unreadable window list: ${String(raw).slice(0, 60)}`);
  }
  const list = Array.isArray(doc) ? doc : doc && typeof doc === "object" && Array.isArray(doc.windows) ? doc.windows : null;
  if (!Array.isArray(list)) throw new Error("unreadable window list");
  const out = [];
  if (!Array.isArray(doc)) {
    const displays = (Array.isArray(doc.displays) ? doc.displays : []).map((d) => ({ x: Number(d?.x), y: Number(d?.y), w: Number(d?.w), h: Number(d?.h) })).filter((d) => [d.x, d.y, d.w, d.h].every(Number.isFinite) && d.w > 0 && d.h > 0);
    const frontPid = Number(doc.front_pid);
    const frontApp = typeof doc.front_app === "string" && doc.front_app ? doc.front_app : void 0;
    const ctx = { ...displays.length ? { displays } : {}, ...Number.isFinite(frontPid) && frontPid > 0 ? { frontPid } : {}, ...frontApp ? { frontApp } : {} };
    if (Object.keys(ctx).length) out.ctx = ctx;
  }
  for (const w of list) {
    const x = Number(w.x), y = Number(w.y), ww = Number(w.w), hh = Number(w.h);
    if (![x, y, ww, hh].every(Number.isFinite) || ww <= 0 || hh <= 0) continue;
    if (String(w.app ?? "") === "Window Server" || Number(w.layer) >= 1e3 || w.alpha !== void 0 && Number(w.alpha) <= 0.01) continue;
    out.push({ id: String(w.id), app: String(w.app ?? ""), ...Number.isFinite(Number(w.pid)) ? { pid: Number(w.pid) } : {}, ...typeof w.title === "string" && w.title ? { title: w.title } : {}, ...w.layer !== void 0 && Number.isFinite(Number(w.layer)) ? { layer: Number(w.layer) } : {}, x, y, w: ww, h: hh });
  }
  return out;
}

export {
  BOUNDS_TOLERANCE_PX,
  preflightEnabled,
  titleHash,
  appMatches,
  stackToPx,
  stackCtxToPx,
  MIN_ORDINARY_PX,
  MIN_DOCUMENT_W,
  MIN_DOCUMENT_H,
  chooseRealWindow,
  pickOwner,
  OVERLAY_SHARE,
  frontOwner,
  isSystemOverlay,
  pickFront,
  explainFront,
  sameAppName,
  idKindOf,
  tagId,
  idKindFor,
  compareWindows,
  sameWindow,
  evaluatePreflight,
  notChecked,
  summarizePreflight,
  parseMacWindowStack
};
//# sourceMappingURL=chunk-HGVXLXW5.js.map

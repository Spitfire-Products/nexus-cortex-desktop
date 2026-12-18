// src/axwindows.ts
var WINDOW_LIST_INCOMPLETE = "WINDOW LIST INCOMPLETE";
var AX_NO_VALUE = -25212;
var AX_ERROR_NAMES = {
  [-25200]: "failure",
  [-25201]: "illegal argument",
  [-25202]: "invalid UI element",
  [-25203]: "invalid observer",
  [-25204]: "cannot complete: the app did not answer",
  [-25205]: "attribute unsupported: the app does not expose its windows to Accessibility",
  [-25206]: "action unsupported",
  [-25207]: "notification unsupported",
  [-25208]: "not implemented",
  [-25209]: "notification already registered",
  [-25210]: "notification not registered",
  [-25211]: "API disabled: Accessibility is not granted to this process",
  [-25212]: "no value",
  [-25213]: "parameterized attribute unsupported",
  [-25214]: "not enough precision"
};
var axErrorText = (code) => `AX error ${code} (${AX_ERROR_NAMES[code] ?? "unknown AX error"})`;
var JXA_WINDOWS_AX = `ObjC.import('ApplicationServices'); ObjC.import('AppKit');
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
var JXA_WINDOWS_SYSTEM_EVENTS = `function run() {
  var se = Application('System Events'), out = { n: 0, rows: [], errs: [] };
  se.processes.whose({ visible: true })().forEach(function (p) {
    var nm = ''; out.n++; try { nm = String(p.name()); } catch (x) {}
    try { p.windows().forEach(function (w) {
      var t = '', g = ''; try { t = w.name(); } catch (x) {} try { var pos = w.position(), sz = w.size(); g = pos[0] + ',' + pos[1] + ' ' + sz[0] + 'x' + sz[1]; } catch (x) {}
      out.rows.push({ a: nm, t: t === null || t === undefined ? '' : String(t), g: g }); }); }
    catch (x) { out.errs.push({ a: nm, m: String(x && x.message ? x.message : x).slice(0, 160) }); } });
  return JSON.stringify(out);
}`;
var AxWindowsError = class extends Error {
  code = "AX_WINDOWS_UNREADABLE";
  list;
  constructor(message, list) {
    super(message);
    this.list = list;
  }
};
var cleanCell = (s) => String(s ?? "").replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, " ");
function parseAxPoint(d) {
  const m = /\bx:\s*(-?\d+(?:\.\d+)?)\s+y:\s*(-?\d+(?:\.\d+)?)/.exec(d ?? "");
  return m ? { x: Math.round(Number(m[1])), y: Math.round(Number(m[2])) } : null;
}
function parseAxSize(d) {
  const m = /\bw:\s*(-?\d+(?:\.\d+)?)\s+h:\s*(-?\d+(?:\.\d+)?)/.exec(d ?? "");
  return m ? { w: Math.round(Number(m[1])), h: Math.round(Number(m[2])) } : null;
}
var geometryText = (p, s) => `${p ? `${p.x},${p.y}` : "?,?"} ${s ? `${s.w}x${s.h}` : "?x?"}`;
function parseAxListing(stdout) {
  const line = String(stdout ?? "").trim().split("\n").filter((l) => l.trim()).pop() ?? "";
  let j;
  try {
    j = JSON.parse(line);
  } catch {
    throw new AxWindowsError(`the window list could not be read \u2014 the Accessibility script printed nothing readable (${JSON.stringify(line.slice(0, 120))}). This is NOT "no windows".`);
  }
  if (!j || !Array.isArray(j.apps)) throw new AxWindowsError('the window list could not be read \u2014 the Accessibility script answered without an app list. This is NOT "no windows".');
  return { trusted: typeof j.trusted === "boolean" ? j.trusted : null, apps: j.apps.map((a) => ({
    app: String(a?.app ?? ""),
    pid: Number(a?.pid ?? -1),
    err: Number(a?.err ?? 0) || 0,
    ...a?.exc ? { exc: String(a.exc) } : {},
    wins: Array.isArray(a?.wins) ? a.wins.map((w) => ({ t: String(w?.t ?? ""), te: Number(w?.te ?? 0) || 0, ...typeof w?.p === "string" ? { p: w.p } : {}, ...typeof w?.s === "string" ? { s: w.s } : {} })) : []
  })) };
}
function summarizeAx(raw) {
  const rows = [];
  const problems = [];
  const seen = /* @__PURE__ */ new Set();
  let ok = 0;
  const problem = (app, code, text) => {
    const k = `${app}\0${text}`;
    if (!seen.has(k)) {
      seen.add(k);
      problems.push({ app, code, text });
    }
  };
  for (const a of raw.apps) {
    const app = cleanCell(a.app || `pid ${a.pid}`);
    if (a.exc) problem(app, null, `script error ${JSON.stringify(a.exc.slice(0, 120))} while reading its windows`);
    else if (a.err !== 0) {
      problem(app, a.err, `${axErrorText(a.err)} reading its windows`);
      continue;
    } else ok++;
    for (const w of a.wins) {
      if (w.te !== 0 && w.te !== AX_NO_VALUE) problem(app, w.te === -1 ? null : w.te, w.te === -1 ? "the title of one of its windows could not be decoded" : `${axErrorText(w.te)} reading the title of one of its windows`);
      const p = parseAxPoint(w.p), s = parseAxSize(w.s);
      rows.push({ app, title: cleanCell(w.te === 0 ? w.t : ""), ...p ? { x: p.x, y: p.y } : {}, ...s ? { w: s.w, h: s.h } : {}, geometry: geometryText(p, s) });
    }
  }
  return { rows, problems, appsAsked: raw.apps.length, appsOk: ok, trusted: raw.trusted };
}
function describeProblems(ps, max = 4) {
  const by = /* @__PURE__ */ new Map();
  for (const p of ps) {
    const k = p.text.replace(/ (reading|while reading) .*$/, "");
    const l = by.get(k) ?? [];
    if (!l.includes(p.app)) l.push(p.app);
    by.set(k, l);
  }
  let left = max;
  const parts = [];
  for (const [k, apps] of by) {
    const take = apps.slice(0, Math.max(1, left));
    left -= take.length;
    parts.push(`${k} for ${take.map((a) => JSON.stringify(a)).join(", ")}${apps.length > take.length ? ` (+${apps.length - take.length} more)` : ""}`);
  }
  return parts.join("; ");
}
var NOT_NONE = 'This is NOT "no windows".';
function blindReason(l) {
  if (l.trusted === false) return `the window list could not be read \u2014 Accessibility is not granted to the process that ran the listing (AXIsProcessTrusted is false${l.problems.length ? `; ${describeProblems(l.problems)}` : ""}). Grant Accessibility to the app that runs this agent (nexus-desktop doctor; nexus-desktop setup-permissions once at the keyboard), then restart that app. ${NOT_NONE}`;
  if (l.appsAsked === 0) return `the window list could not be read \u2014 macOS reported no running regular app, so there is nothing to ask. ${NOT_NONE}`;
  if (l.appsOk === 0) return `the window list could not be read \u2014 the Accessibility API refused every app: ${describeProblems(l.problems)}. ${NOT_NONE}`;
  if (l.rows.length === 0 && l.problems.length) return `the window list could not be read completely \u2014 no window was seen in the ${l.appsOk} app(s) that answered, but ${new Set(l.problems.map((p) => p.app)).size} app(s) did not: ${describeProblems(l.problems)}. Nothing can be said about their windows. ${NOT_NONE}`;
  return null;
}
var problemLine = (p) => `${WINDOW_LIST_INCOMPLETE}: app ${JSON.stringify(p.app)}: ${p.text}`;
function listingText(l, answeredBy = "the Accessibility API") {
  const lines = l.rows.map((r) => `${r.app}	${r.title}	${r.geometry}`);
  for (const p of l.problems) lines.push(problemLine(p));
  if (!l.rows.length && !l.problems.length) return `(no windows \u2014 ${answeredBy} answered for all ${l.appsOk} apps)`;
  return lines.join("\n");
}
function windowListProblems(text) {
  const out = [];
  for (const line of String(text ?? "").split("\n")) {
    if (!line.startsWith(`${WINDOW_LIST_INCOMPLETE}: app `)) continue;
    const m = /^WINDOW LIST INCOMPLETE: app ("(?:[^"\\]|\\.)*"): (.*)$/.exec(line);
    if (!m) {
      out.push({ app: "", message: line.slice(WINDOW_LIST_INCOMPLETE.length + 2) });
      continue;
    }
    let app = "";
    try {
      app = JSON.parse(m[1]);
    } catch {
      app = m[1];
    }
    out.push({ app, message: m[2] });
  }
  return out;
}
var isWindowNoteLine = (line) => /^\(no (visible )?windows/i.test(line) || line.startsWith(`${WINDOW_LIST_INCOMPLETE}: `);
var describeWindowProblems = (ps, max = 3) => `${ps.slice(0, max).map((p) => `${JSON.stringify(p.app)}: ${p.message}`).join("; ")}${ps.length > max ? ` (+${ps.length - max} more)` : ""}`;
async function readAxListing(runJxa) {
  let out;
  try {
    out = await runJxa(JXA_WINDOWS_AX);
  } catch (e) {
    throw new AxWindowsError(`the window list could not be read \u2014 the Accessibility script failed to run: ${String(e?.message ?? e).slice(0, 300)}. ${NOT_NONE}`);
  }
  const raw = parseAxListing(out);
  const s = summarizeAx(raw);
  const blind = blindReason(s);
  return { raw, list: { ...s, text: blind ? "" : listingText(s) }, blind };
}
async function listWindowsAx(runJxa) {
  const r = await readAxListing(runJxa);
  if (r.blind) throw new AxWindowsError(r.blind, r.list);
  return r.list;
}
function listFromSystemEvents(stdout) {
  const line = String(stdout ?? "").trim().split("\n").filter((l) => l.trim()).pop() ?? "";
  let j;
  try {
    j = JSON.parse(line);
  } catch {
    throw new AxWindowsError(`the System Events window list printed nothing readable (${JSON.stringify(line.slice(0, 120))}). ${NOT_NONE}`);
  }
  const rows = (Array.isArray(j?.rows) ? j.rows : []).map((r) => ({ app: cleanCell(r?.a), title: cleanCell(r?.t), geometry: String(r?.g || "?,? ?x?") }));
  const problems = (Array.isArray(j?.errs) ? j.errs : []).map((e) => ({ app: cleanCell(e?.a) || "?", code: null, text: `System Events error ${JSON.stringify(String(e?.m ?? "").slice(0, 120))} reading its windows` }));
  const n = Number(j?.n ?? 0), ok = Math.max(0, n - problems.length);
  const s = { rows, problems, appsAsked: n, appsOk: ok, trusted: null };
  const blind = n === 0 ? `the System Events window list found no visible process. ${NOT_NONE}` : ok === 0 ? `System Events refused every visible app: ${describeProblems(problems)}. ${NOT_NONE}` : blindReason(s);
  if (blind) throw new AxWindowsError(blind, { ...s, text: "" });
  return { ...s, text: listingText(s, "System Events") };
}

export {
  WINDOW_LIST_INCOMPLETE,
  AX_NO_VALUE,
  AX_ERROR_NAMES,
  axErrorText,
  JXA_WINDOWS_AX,
  JXA_WINDOWS_SYSTEM_EVENTS,
  AxWindowsError,
  cleanCell,
  parseAxPoint,
  parseAxSize,
  geometryText,
  parseAxListing,
  summarizeAx,
  describeProblems,
  blindReason,
  problemLine,
  listingText,
  windowListProblems,
  isWindowNoteLine,
  describeWindowProblems,
  readAxListing,
  listWindowsAx,
  listFromSystemEvents
};
//# sourceMappingURL=chunk-QX2ZTZWU.js.map

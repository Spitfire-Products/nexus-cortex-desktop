import {
  lookOfMemo
} from "./chunk-YKAOWSYK.js";
import {
  createDesktop,
  desktopMode
} from "./chunk-KWSMGNMY.js";
import {
  defaultSharedStop,
  runPanic
} from "./chunk-45N44FP4.js";
import {
  compareWindows,
  titleHash
} from "./chunk-HGVXLXW5.js";

// src/guards-cli.ts
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
function frontReportLines(rep, memo) {
  const L = ["nexus-desktop doctor --front   (read-only: nothing is typed, clicked or moved; no window title is printed, only its length and an 8-hex hash)"];
  L.push(`backend: ${rep.backend}   (window id kinds: stack ${rep.id_kinds?.stack}, state ${rep.id_kinds?.state})`);
  const f = rep.front ?? {};
  if (f.read !== "ok") L.push(`front application: not readable \u2014 ${f.read}`);
  else L.push(`front application: ${f.app}   front window title: length ${f.title_len}, hash ${f.title_hash}`);
  L.push(`front window id, state source:  ${rep.state_source?.id ?? "none"}${rep.state_source?.note ? `   (${rep.state_source.note})` : ""}`);
  const st = rep.stack_source ?? {};
  if (st.read !== "ok") L.push(`front window id, stack source:  not read \u2014 ${st.read}`);
  else {
    L.push(`front window id, stack source:  ${st.picked_id ?? "none"}   (${st.windows_in_stack} windows in the stack; displays ${st.context?.displays ?? "?"}; front pid ${st.context?.front_pid ?? "?"}${st.context?.front_app ? `; front app per stack ${st.context.front_app}` : ""})`);
    const ws = st.windows_of_front_application ?? [];
    L.push(`windows of the front application in the stack: ${ws.length}${st.more ? ` (+${st.more} more)` : ""}`);
    for (const w of ws) L.push(`  ${w.picked ? "*" : " "} id ${w.id}  layer ${w.layer ?? "-"}  size ${w.size[0]}x${w.size[1]} at ${w.at[0]},${w.at[1]}${w.minimised ? "  minimised" : ""}  title length ${w.title_len} hash ${w.title_hash}`);
    if (ws.length) L.push("  (* = the window the keys-and-text rule takes as the front window)");
    const why = { "main-window": "the application's main window (its title, read from the system, matches exactly one window)", titled: "the front-most window with a title (untitled windows smaller than a document were skipped)", "document-sized": "the front-most document-sized window (none has a title, or the front-most one is untitled and big)", largest: "the largest window (none has a title and none is document-sized)", only: "the only window", unfiltered: "no size rule on this platform: the front-most window", none: "none: no window of the stack could be matched to the front application (a window with no process id has no owner to match by)" };
    if (ws.length) L.push(`why the rule picked it: ${why[st.pick_why] ?? st.pick_why}   (document size: at least ${st.thresholds?.document_px?.[0]}x${st.thresholds?.document_px?.[1]}; tiny: under ${st.thresholds?.tiny_px} px; both in ${st.thresholds?.unit ?? "pixels"})`);
    for (const w of ws.filter((x) => x.skipped)) L.push(`  skipped (${w.skipped === "tiny" ? "tiny" : "bubble-sized"}): id ${w.id}  size ${w.size[0]}x${w.size[1]}  title length ${w.title_len}${w.skipped === "bubble-sized" ? "  (an untitled helper window such as a text-input bubble)" : ""}`);
  }
  const r = rep.resolved ?? {};
  L.push(r.why ? `front window as the rule reads it: unreadable \u2014 ${r.why}   (keys and text would be refused)` : `front window as the rule reads it: ${r.app}, id ${r.id ?? "none"}, title length ${r.title_len} hash ${r.title_hash}`);
  if (!memo) L.push("scan memo: none (no scan has been remembered in this home): sameWindow(front, look) is not computed");
  else {
    const look = lookOfMemo(memo);
    const lid = memo.look?.id;
    const kind = (id) => /^([a-z][a-z0-9]{0,7}):/.exec(id ?? "")?.[1];
    L.push(`scan memo: state ${memo.state_id ?? "?"}, level ${memo.level}, look application ${look?.app ?? "?"}, look id ${lid ?? "none"}${lid && !kind(lid) ? " (a bare id of an older memo: not comparable)" : ""} (kind ${kind(lid) ?? "none"}), look title ${look?.title ? `length ${look.title.length}, hash ${titleHash(look.title)}` : "none"}`);
    if (r.why || !look) L.push("sameWindow(front, look): not computed (front or look unknown)");
    else {
      const front = { app: r.app, ...r.id ? { id: r.id } : {}, ...r.title_len ? { th: r.title_hash } : {} };
      const lk = { ...look, ...look.title ? { th: titleHash(look.title) } : {} };
      const c = compareWindows(front, lk);
      L.push(`sameWindow(front, look): ${c.same}   by ${c.by === "ids" ? `ids (${kind(front.id)} = ${kind(lk.id)}: ${front.id} ${c.same ? "==" : "!="} ${lk.id})` : c.by === "title" ? `application + title hash${front.id && lk.id ? ` (the ids are of different kinds: ${kind(front.id)} / ${kind(lk.id)})` : front.id || lk.id ? " (one side has no id)" : " (neither side has an id)"}` : "application only (a title is unknown on one side)"}`);
    }
  }
  return L;
}
async function runGuardsCli(argv, deps = {}) {
  const cmd = argv[0];
  const make = (home) => {
    try {
      return (deps.create ?? createDesktop)({ mode: desktopMode() ?? "real", home });
    } catch (e) {
      if (!process.env.NEXUS_DESKTOP_CORE) throw e;
      process.stderr.write(`${e.message}
`);
      return null;
    }
  };
  if (cmd === "doctor" && argv.includes("--front")) {
    const home = process.env.NEXUS_BROWSER_HOME ?? path.join(os.homedir(), ".nexus-cortex", "browser");
    const d = make(home);
    if (!d) return 2;
    try {
      const r = await d.handle({ action: "verb_front_report", screenshot: false });
      if (r.isError) {
        process.stdout.write(r.content.map((c) => c.text).filter(Boolean).join("\n") + "\n");
        return 1;
      }
      let memo = null;
      try {
        memo = JSON.parse(fs.readFileSync(path.join(home, "last-verb-scan.json"), "utf8"));
      } catch {
      }
      process.stdout.write(frontReportLines(JSON.parse(String(r.content.find((c) => c.type === "text")?.text ?? "{}")), memo).join("\n") + "\n");
      return 0;
    } finally {
      await d.close();
    }
  }
  if (cmd === "panic") {
    if (argv.includes("--help") || argv.includes("-h")) {
      process.stdout.write("nexus-desktop panic [--for MINUTES] [--kill-legacy]   write the per-user stop file (every desktop server of this user stops acting, and a newly started one too), stop every registered nexus-desktop server by exact process identity, list the ones that predate the registry\n");
      return 0;
    }
    const envStop = process.env.NEXUS_DESKTOP_STOP_FILE;
    const shared = envStop && envStop !== "home" ? envStop : defaultSharedStop();
    const homes = /* @__PURE__ */ new Set([path.join(os.homedir(), ".nexus-cortex", "browser"), ...process.env.NEXUS_BROWSER_HOME ? [process.env.NEXUS_BROWSER_HOME] : []]);
    return runPanic(argv, { sharedStop: shared, extraStopFiles: [...homes].map((h) => path.join(h, "DESKTOP_STOP")) });
  }
  if (cmd === "cleanup") {
    if (argv.includes("--help") || argv.includes("-h") || !(argv.includes("--dry-run") || argv.includes("--close"))) {
      process.stdout.write("nexus-desktop cleanup --dry-run | --close   list / close exactly the windows this server opened (the cleanup ledger), without saving; never any other window\n");
      return argv.includes("--help") || argv.includes("-h") ? 0 : 2;
    }
    const home = process.env.NEXUS_BROWSER_HOME ?? path.join(os.homedir(), ".nexus-cortex", "browser");
    const d = make(home);
    if (!d) return 2;
    try {
      const r = await d.handle({ action: "cleanup", op: argv.includes("--close") ? "close" : "list" });
      process.stdout.write(r.content.map((c) => c.text).filter(Boolean).join("\n") + "\n");
      return r.isError ? 1 : 0;
    } finally {
      await d.close();
    }
  }
  if (cmd === "windows") {
    if (argv.includes("--help") || argv.includes("-h")) {
      process.stdout.write('nexus-desktop windows   print the open windows (app, title, position). Exit 1 and a text starting "windows: not permitted \u2014" when the list may not be read (unattended, Accessibility not granted): run nexus-desktop setup-permissions once at the keyboard. Exit 1 and an error text when it cannot be read; "(no windows \u2014 \u2026)" only when every app answered. Needs Accessibility only\n');
      return 0;
    }
    const home = process.env.NEXUS_BROWSER_HOME ?? path.join(os.homedir(), ".nexus-cortex", "browser");
    const d = make(home);
    if (!d) return 2;
    try {
      const r = await d.handle({ action: "windows" });
      process.stdout.write(r.content.map((c) => c.text).filter(Boolean).join("\n") + "\n");
      return r.isError ? 1 : 0;
    } finally {
      await d.close();
    }
  }
  return null;
}

export {
  frontReportLines,
  runGuardsCli
};
//# sourceMappingURL=chunk-BUN7WBMB.js.map

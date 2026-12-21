import {
  registerVerbTools,
  verbsEnabled
} from "./chunk-KEREDULU.js";
import {
  registerDesktopTool
} from "./chunk-WGW7AYVG.js";
import {
  PERM_ALLOWS,
  SETTINGS_URL,
  SYSTEM_EVENTS,
  TRIGGER_AX_JXA,
  TRIGGER_SR_JXA,
  canonicalAppName,
  collectStatus,
  describeDialogs,
  detectHostApp,
  formatStatus,
  isUnattended,
  macDialogCheck,
  macProbe,
  readRecord,
  recordFile,
  triggerAutomationScript,
  writeRecord
} from "./chunk-VMFQSZQF.js";

// src/mcp.ts
import os from "node:os";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
async function createDesktopMCP(opts = {}) {
  const home = opts.home ?? process.env.NEXUS_BROWSER_HOME ?? path.join(os.homedir(), ".nexus-cortex", "browser");
  const server = new McpServer({ name: "nexus-desktop", version: "0.15.0" });
  const desktop = registerDesktopTool(server, home, typeof opts.preflight === "boolean" ? { preflight: opts.preflight } : {});
  if (!desktop) throw new Error("nexus-desktop: NEXUS_DESKTOP is not set to virtual|real \u2014 run `cortex desktop enable`");
  const verbs = opts.verbs ?? verbsEnabled() ? registerVerbTools(server, desktop, home) : void 0;
  return { server, desktop, verbs, async close() {
    try {
      await desktop.close?.();
    } catch {
    }
  } };
}

// src/permissions-cli.ts
import fs from "node:fs";
import os2 from "node:os";
import path2 from "node:path";
import { execFile } from "node:child_process";
var defaultHome = (env = process.env) => env.NEXUS_BROWSER_HOME ?? path2.join(os2.homedir(), ".nexus-cortex", "browser");
var realExec = (cmd, args, o) => new Promise((resolve) => {
  const c = execFile(cmd, args, { timeout: o?.timeoutMs ?? 3e4, maxBuffer: 4 << 20, encoding: "utf8" }, (err, stdout, stderr) => resolve({ code: err ? typeof err.code === "number" ? err.code : 1 : 0, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") }));
  c.stdin?.end();
});
async function realDeps() {
  const readline = await import("node:readline");
  let rl = null;
  const tty = !!process.stdin.isTTY && !!process.stdout.isTTY;
  return {
    out: (s) => {
      process.stdout.write(`${s}
`);
    },
    ask: (q) => new Promise((resolve) => {
      rl ??= readline.createInterface({ input: process.stdin, output: process.stdout });
      rl.question(q, (a) => resolve(a));
    }),
    interactive: tty,
    exec: realExec,
    probe: macProbe(realExec),
    dialogs: macDialogCheck(realExec),
    platform: process.platform,
    home: defaultHome(),
    env: process.env,
    host: detectHostApp()
  };
}
function appsNamedInHome(home) {
  const out = /* @__PURE__ */ new Set();
  const addScript = (src) => {
    for (const line of src.split("\n")) {
      let m;
      if (m = /^\s*launch\s+(.+?)\s*$/i.exec(line)) out.add(m[1]);
      if (m = /^\s*menu\s+.*@(.+?)\s*$/i.exec(line)) out.add(m[1]);
      if (m = /^\s*shortcut\s+([^|]+?)\s*\|/i.exec(line)) out.add(m[1]);
      if (m = /^\s*focus\s+([^|]+?)\s*\|/i.exec(line)) out.add(m[1]);
    }
  };
  const readDir = (d, f) => {
    try {
      for (const n of fs.readdirSync(d)) if (n.endsWith(".json")) {
        try {
          f(JSON.parse(fs.readFileSync(path2.join(d, n), "utf8")));
        } catch {
        }
      }
    } catch {
    }
  };
  readDir(path2.join(home, "macros"), (j) => {
    if (typeof j?.script === "string") addScript(j.script);
  });
  readDir(path2.join(home, "apps"), (j) => {
    for (const a of j?.match?.host_apps ?? []) if (typeof a === "string") out.add(a);
    for (const m of j?.macros ?? []) if (typeof m?.script === "string") addScript(m.script);
  });
  return [...out].map(canonicalAppName).filter((n) => n && n !== SYSTEM_EVENTS);
}
function readTargetList(home) {
  try {
    const j = JSON.parse(fs.readFileSync(path2.join(home, "automation-targets.json"), "utf8"));
    return Array.isArray(j?.targets) ? j.targets.map(String).map(canonicalAppName) : [];
  } catch {
    return [];
  }
}
var DEFAULT_OPTIONAL_TARGETS = ["Finder"];
function targetsFor(d, extra) {
  const optional = [.../* @__PURE__ */ new Set([...DEFAULT_OPTIONAL_TARGETS, ...readTargetList(d.home), ...appsNamedInHome(d.home), ...extra.map(canonicalAppName)])].filter((n) => n && n !== SYSTEM_EVENTS);
  return { required: [SYSTEM_EVENTS], optional };
}
var isNeeded = (r) => r.kind === "accessibility" || r.kind === "screen_recording" || r.id === `automation:${SYSTEM_EVENTS}`;
function saveGranted(d, s, via) {
  const rec = readRecord(d.home);
  const at = (d.now ?? (() => /* @__PURE__ */ new Date()))().toISOString();
  rec.host = d.host.bundle_id ?? rec.host;
  for (const r of s.rows) {
    if (r.kind === "input_monitoring") continue;
    if (r.state === "granted") rec.recorded[r.id] = { at, via };
    else if (r.state === "denied" || r.state === "not_granted" || r.state === "not_asked") delete rec.recorded[r.id];
  }
  writeRecord(d.home, rec);
}
async function permissionStatus(d, extraTargets = []) {
  return collectStatus({ probe: d.probe, host: d.host, unattended: isUnattended(d.env), platform: d.platform, targets: [...readTargetList(d.home), ...extraTargets], home: d.home });
}
async function runDoctor(d, opts = {}) {
  if (opts.dialogs) {
    const rows = d.platform === "darwin" ? await d.dialogs() : [];
    d.out(rows.length ? `system dialogs on screen: ${describeDialogs(rows)}` : "no macOS permission / authentication dialog is on screen");
    return 0;
  }
  const s = await collectStatus({ probe: d.probe, host: d.host, unattended: isUnattended(d.env), platform: d.platform, targets: [...readTargetList(d.home), ...opts.targets ?? []], home: d.home });
  if (opts.json) d.out(JSON.stringify(s, null, 1));
  else d.out(formatStatus(s));
  if (s.platform === "darwin") saveGranted(d, s, "doctor");
  const rec = readRecord(d.home);
  const sameHost = !rec.host || !d.host.bundle_id || rec.host === d.host.bundle_id;
  const passes = (r) => r.state === "granted" || r.state === "unknown" && sameHost && !!rec.recorded[r.id];
  return s.platform !== "darwin" || s.rows.filter(isNeeded).every(passes) ? 0 : 1;
}
var SETUP_CONFIRM_PHRASE = "set up desktop permissions";
async function runSetupPermissions(d, opts = {}) {
  if (d.platform !== "darwin") {
    d.out(`setup-permissions: nothing to do on ${d.platform} (these are macOS permissions).`);
    return 0;
  }
  if (!d.interactive || opts.yes) {
    d.out("Refused: setup-permissions raises macOS permission dialogs, so it needs a person at the keyboard of this Mac in a terminal (no --yes, no script, no scheduled run). Run it yourself once; after that, scheduled work never shows a dialog.");
    return 1;
  }
  d.out(`This will walk the macOS permissions the desktop tool needs, ONE dialog at a time, for the app macOS holds responsible: ${d.host.name}${d.host.bundle_id ? ` (${d.host.bundle_id})` : ""}.`);
  if (d.host.note) d.out(`  note: ${d.host.note}`);
  d.out("Nothing is clicked for you: every macOS dialog is answered by you.");
  const typed = (await d.ask(`Type "${SETUP_CONFIRM_PHRASE}" to continue: `)).trim().toLowerCase();
  if (typed !== SETUP_CONFIRM_PHRASE) {
    d.out("Not started.");
    return 1;
  }
  const tg = targetsFor(d, opts.targets ?? []);
  const wantedAuto = [...tg.required];
  if (!opts.skipOptional) {
    for (const t of tg.optional) {
      const a = (await d.ask(`Also allow Automation for ${t}? (needed only if an AppleScript path talks to ${t}) [y/N] `)).trim().toLowerCase();
      if (a === "y" || a === "yes") wantedAuto.push(t);
    }
    for (; ; ) {
      const more = (await d.ask("Another app to allow Automation for (name, or Enter to finish): ")).trim();
      if (!more) break;
      wantedAuto.push(canonicalAppName(more));
    }
  }
  const recheck = async () => collectStatus({ probe: d.probe, host: d.host, unattended: false, platform: d.platform, targets: wantedAuto, home: d.home });
  let status = await recheck();
  const stateOf = (id) => status.rows.find((r) => r.id === id)?.state;
  if (stateOf("accessibility") !== "granted") {
    d.out("\n[1/" + (2 + wantedAuto.length) + "] Accessibility \u2014 lets the tool move the mouse, click and press keys for you.");
    d.out(`  macOS will show: "${d.host.name} would like to control this computer using accessibility features", with a button that opens System Settings. Turn ${d.host.name} ON in the list.`);
    await d.ask("  Press Enter to show it (or type s to skip): ").then(async (a) => {
      if (a.trim().toLowerCase() === "s") return;
      await d.exec("osascript", ["-l", "JavaScript", "-e", TRIGGER_AX_JXA], { timeoutMs: 2e4 });
    });
    await waitForGrant(d, "accessibility", recheck, (s) => {
      status = s;
    });
  } else d.out("\n[1] Accessibility \u2014 already granted.");
  if (stateOf("screen_recording") !== "granted") {
    d.out("\n[2/" + (2 + wantedAuto.length) + "] Screen Recording \u2014 lets screenshots show the other apps' windows (without it a screenshot is only the wallpaper).");
    d.out(`  macOS will show: "${d.host.name} would like to record this computer's screen", with a button that opens System Settings. Turn ${d.host.name} ON, then quit and reopen ${d.host.name} if macOS asks.`);
    await d.ask("  Press Enter to show it (or type s to skip): ").then(async (a) => {
      if (a.trim().toLowerCase() === "s") return;
      await d.exec("osascript", ["-l", "JavaScript", "-e", TRIGGER_SR_JXA], { timeoutMs: 2e4 });
    });
    await waitForGrant(d, "screen_recording", recheck, (s) => {
      status = s;
    });
  } else d.out("\n[2] Screen Recording \u2014 already granted.");
  let n = 3;
  for (const t of wantedAuto) {
    const id = `automation:${t}`;
    if (stateOf(id) === "granted") {
      d.out(`
[${n}] Automation: ${t} \u2014 already granted.`);
      n++;
      continue;
    }
    d.out(`
[${n}/${2 + wantedAuto.length}] Automation: ${t} \u2014 lets the tool send commands to ${t}${t === SYSTEM_EVENTS ? " (typing text, listing windows, the accessibility tree)" : ""}.`);
    d.out(`  macOS will show: "${d.host.name} wants access to control ${t}. Allowing control will provide access to documents and data in ${t}\u2026" \u2014 click OK.${t === SYSTEM_EVENTS ? "" : ` This opens ${t} if it is not running.`}`);
    const a = (await d.ask("  Press Enter to show it (or type s to skip): ")).trim().toLowerCase();
    if (a !== "s") {
      d.out("  waiting for your answer\u2026");
      const r = await d.exec("osascript", ["-e", triggerAutomationScript(t)], { timeoutMs: 13e4 });
      d.out(r.code === 0 ? "  answered: allowed." : /-1743/.test(r.stderr) ? "  answered: NOT allowed (denied). Change it in System Settings > Privacy & Security > Automation." : `  no answer recorded (${(r.stderr.trim().split("\n").pop() ?? `exit ${r.code}`).slice(0, 120)}).`);
    }
    status = await recheck();
    n++;
  }
  status = await recheck();
  d.out("\n" + formatStatus({ ...status, unattended: isUnattended(d.env) }));
  saveGranted(d, status, "setup-permissions");
  const ok = status.rows.filter(isNeeded).every((r) => r.state === "granted");
  d.out(ok ? `
Done. Scheduled / unattended work will not raise a macOS dialog for ${d.host.name}. (The record is in ${recordFile(d.home).replace(os2.homedir(), "~")}.)` : `
Some permissions are still missing (listed above). Run setup-permissions again, or grant them in System Settings > Privacy & Security, then run \`nexus-desktop doctor\`.`);
  return ok ? 0 : 1;
}
async function waitForGrant(d, kind, recheck, set) {
  for (let i = 0; i < 3; i++) {
    const s2 = await recheck();
    set(s2);
    if (s2.rows.find((r) => r.id === kind)?.state === "granted") {
      d.out("  granted.");
      return;
    }
    if (i === 0) {
      d.out(`  Not granted yet. Opening System Settings (${PERM_ALLOWS[kind].split(",")[0]}): turn ${d.host.name} ON.`);
      await d.exec("open", [SETTINGS_URL[kind]], { timeoutMs: 1e4 });
    }
    const a = (await d.ask("  Press Enter when done to check again (or type s to skip): ")).trim().toLowerCase();
    if (a === "s") return;
  }
  const s = await recheck();
  set(s);
  if (s.rows.find((r) => r.id === kind)?.state !== "granted") d.out(`  Still not granted. If you turned it on, quit and reopen ${d.host.name} and run setup-permissions again.`);
}
async function runPermissionsCli(argv, deps) {
  const cmd = argv[0];
  if (cmd !== "doctor" && cmd !== "status" && cmd !== "setup-permissions") return null;
  if (!deps && process.platform === "win32") {
    if (cmd === "setup-permissions") {
      console.log('setup-permissions is a macOS step: Windows has no permission dialogs. Run "nexus-desktop doctor" to check the PowerShell helper.');
      return 0;
    }
    return (await import("./windows.js")).runWindowsDoctor(argv.slice(1));
  }
  const flags = new Set(argv.slice(1));
  if (flags.has("--help") || flags.has("-h")) {
    console.log([
      "nexus-desktop doctor [--json] [--dialogs] [--targets App1,App2]   show which macOS permissions are granted (never raises a dialog)",
      "nexus-desktop doctor --front   read-only report of the front window as the keys-and-text rule reads it (ids with their kind, the windows of the front application, the remembered scan; no window titles; nothing typed or clicked)",
      "nexus-desktop setup-permissions [--yes] [--required-only] [--targets App1,App2]   ask macOS for each missing permission, one dialog at a time (run at the keyboard)"
    ].join("\n"));
    return 0;
  }
  const tIdx = argv.indexOf("--targets");
  const targets = tIdx >= 0 && argv[tIdx + 1] ? argv[tIdx + 1].split(",").map((x) => x.trim()).filter(Boolean) : [];
  const d = deps ?? await realDeps();
  const code = cmd === "setup-permissions" ? await runSetupPermissions(d, { yes: flags.has("--yes") || flags.has("-y"), targets, skipOptional: flags.has("--required-only") }) : await runDoctor(d, { json: flags.has("--json"), dialogs: flags.has("--dialogs"), targets });
  return code;
}

export {
  createDesktopMCP,
  realDeps,
  appsNamedInHome,
  readTargetList,
  permissionStatus,
  runDoctor,
  SETUP_CONFIRM_PHRASE,
  runSetupPermissions,
  runPermissionsCli
};
//# sourceMappingURL=chunk-WK4PCF4J.js.map

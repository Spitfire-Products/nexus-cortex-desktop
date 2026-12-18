// test/probe-ax-windows.mjs — READ-ONLY probe of the macOS window list. It makes no window, opens no app, sends no key or click, and raises no dialog:
// the Accessibility API needs no Automation permission, and the permission check it prints is the silent one (AXIsProcessTrusted / CGPreflightScreenCaptureAccess).
//
//     node node_modules/@nexus-cortex/desktop/test/probe-ax-windows.mjs [--raw]
//
// Why it exists: if `nexus-desktop windows` or test/field-mac.mjs still says something is wrong with the window list, this shows, per app, exactly what the Accessibility
// API answered, so the person at the Mac can see which app, which AX error code, or which part of the answer is the problem, and send the output back.
// It runs the SAME code path as the tool: macAxWindowRead() (the script + parser that `windows` uses) and macBackend().windows() (the action itself, with the interactive
// fallback switched off, so nothing can raise a dialog).
//
// Output: one JSON object per line.
//   1. {"probe":"ax-windows", version, macos, node, host, unattended, host_chain, permissions}   who is asking, as macOS sees it
//   2. one {"app", "pid", "windows", "titles", "ax_error", ...} per regular app            what Accessibility answered for that app
//   3. {"summary":{...}, "tool":{...}}                                                      the verdict, and what the `windows` action returns now
// Privacy: a window title that looks like a path or an email address is printed as its first 3 characters + "…" (and a title longer than 60 characters is cut); app names
// are printed as they are. --raw adds the raw AXPosition / AXSize descriptions of the first 2 windows of each app (numbers only) to see how a position is written.
// Exit codes: 0 the list is usable, 1 it is not (the summary says why), 2 not macOS.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { redactTitle } from './field-mac-lib.mjs';

const out = (o) => console.log(JSON.stringify(o));
if (process.platform !== 'darwin') { out({ probe: 'ax-windows', error: 'this probe runs on macOS only. Nothing was done.', platform: process.platform }); process.exit(2); }
const raw = process.argv.includes('--raw');
const here = new URL('.', import.meta.url);
const { macAxWindowRead, macBackend } = await import(new URL('../dist/desktop.js', here).href);
const { detectHostApp, isUnattended, macProbe } = await import(new URL('../dist/permissions.js', here).href);
const { axErrorText, parseAxPoint, parseAxSize } = await import(new URL('../dist/axwindows.js', here).href);

// the process chain from this process upwards (names only: the last path component of the command)
function chain() {
  const rows = []; let pid = process.pid;
  for (let i = 0; i < 10 && pid > 1; i++) {
    try { const r = execFileSync('ps', ['-o', 'ppid=,comm=', '-p', String(pid)], { encoding: 'utf8', timeout: 4000 }).trim().match(/^(\d+)\s+(.*)$/); if (!r) break; rows.push({ pid, name: r[2].split('/').pop() }); pid = Number(r[1]); }
    catch { break; }
  }
  return rows;
}
let version = null; try { version = JSON.parse(fs.readFileSync(new URL('../package.json', here), 'utf8')).version; } catch { /* unknown */ }
let perms = {}; try { const p = await macProbe()([]); perms = { accessibility: p.accessibility, screen_recording: p.screen_recording, ...(p.error ? { error: p.error } : {}) }; } catch (e) { perms = { error: String(e?.message ?? e).slice(0, 160) }; }
out({ probe: 'ax-windows', version, macos: os.release(), node: process.version, host: detectHostApp(), unattended: isUnattended(), host_chain: chain(), permissions: perms });

let read;
try { read = await macAxWindowRead(); }
catch (e) { out({ summary: { usable: false, error: String(e?.message ?? e).slice(0, 600) } }); process.exit(1); }

let windows = 0, decoded = 0, titleErrors = 0;
for (const a of read.raw.apps) {
  const titles = a.wins.map((w) => (w.te === 0 ? redactTitle(w.t) : w.te === -25212 ? '' : `(title error ${w.te})`));
  for (const w of a.wins) { windows++; if (parseAxPoint(w.p) && parseAxSize(w.s)) decoded++; if (w.te !== 0 && w.te !== -25212) titleErrors++; }
  out({ app: a.app, pid: a.pid, windows: a.wins.length, titles, titleless: a.wins.filter((w) => w.te === -25212).length,
    ax_error: a.err || null, ...(a.err ? { ax_error_text: axErrorText(a.err) } : {}), ...(a.exc ? { script_error: a.exc } : {}),
    ...(raw ? { raw_geometry: a.wins.slice(0, 2).map((w) => ({ position: w.p ?? null, size: w.s ?? null })) } : {}) });
}

// what the tool's own `windows` action returns now (interactive fallback OFF: nothing can raise a dialog)
let tool;
try { const text = await macBackend([], false, { mayPrompt: () => false, known: async () => true }).windows(); const lines = text.split('\n'); tool = { ok: true, lines: lines.length, empty_claim: /^\(no windows/.test(text), incomplete: lines.filter((l) => l.startsWith('WINDOW LIST INCOMPLETE')).length }; }
catch (e) { tool = { ok: false, error: String(e?.message ?? e).slice(0, 600) }; }
out({ summary: { usable: !read.blind, blind: read.blind, trusted: read.raw.trusted, apps_asked: read.list.appsAsked, apps_ok: read.list.appsOk, windows, geometry_decoded: `${decoded} of ${windows}`, title_errors: titleErrors,
  problems: read.list.problems.map((p) => ({ app: p.app, code: p.code, text: p.text })) }, tool });
process.exit(read.blind || !tool.ok ? 1 : 0);

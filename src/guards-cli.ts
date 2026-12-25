// guards-cli.ts — `nexus-desktop doctor --front` (rc4: what the keys-and-text rule sees, read-only), `nexus-desktop panic [--for MINUTES] [--kill-legacy]` and `nexus-desktop cleanup --dry-run | --close` (rc2; see guards.ts), and `nexus-desktop windows` (0.14.0: read the window list).
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createDesktop, desktopMode } from './desktop.js';
import { defaultSharedStop, runPanic } from './guards.js';
import { compareWindows, titleHash, type Ident } from './preflight.js';
import { lookOfMemo } from './verbs.js';

export interface GuardsCliDeps { create?: typeof createDesktop }

/** The report `nexus-desktop doctor --front` prints, as lines. Pure: `rep` is the verb_front_report answer, `memo` the remembered scan (or null). NO window titles: a length and an 8-hex hash. */
export function frontReportLines(rep: any, memo: any | null): string[] {
  const L: string[] = ['nexus-desktop doctor --front   (read-only: nothing is typed, clicked or moved; no window title is printed, only its length and an 8-hex hash)'];
  L.push(`backend: ${rep.backend}   (window id kinds: stack ${rep.id_kinds?.stack}, state ${rep.id_kinds?.state})`);
  const f = rep.front ?? {};
  if (f.read !== 'ok') L.push(`front application: not readable — ${f.read}`);
  else L.push(`front application: ${f.app}   front window title: length ${f.title_len}, hash ${f.title_hash}`);
  L.push(`front window id, state source:  ${rep.state_source?.id ?? 'none'}${rep.state_source?.note ? `   (${rep.state_source.note})` : ''}`);
  const st = rep.stack_source ?? {};
  if (st.read !== 'ok') L.push(`front window id, stack source:  not read — ${st.read}`);
  else {
    L.push(`front window id, stack source:  ${st.picked_id ?? 'none'}   (${st.windows_in_stack} windows in the stack; displays ${st.context?.displays ?? '?'}; front pid ${st.context?.front_pid ?? '?'}${st.context?.front_app ? `; front app per stack ${st.context.front_app}` : ''})`);
    const ws: any[] = st.windows_of_front_application ?? [];
    L.push(`windows of the front application in the stack: ${ws.length}${st.more ? ` (+${st.more} more)` : ''}`);
    for (const w of ws) L.push(`  ${w.picked ? '*' : ' '} id ${w.id}  layer ${w.layer ?? '-'}  size ${w.size[0]}x${w.size[1]} at ${w.at[0]},${w.at[1]}${w.minimised ? '  minimised' : ''}  title length ${w.title_len} hash ${w.title_hash}`);
    if (ws.length) L.push('  (* = the window the keys-and-text rule takes as the front window)');
    const why: Record<string, string> = { 'main-window': 'the application\'s main window (its title, read from the system, matches exactly one window)', titled: 'the front-most window with a title (untitled windows smaller than a document were skipped)', 'document-sized': 'the front-most document-sized window (none has a title, or the front-most one is untitled and big)', largest: 'the largest window (none has a title and none is document-sized)', only: 'the only window', unfiltered: 'no size rule on this platform: the front-most window', none: 'none: no window of the stack could be matched to the front application (a window with no process id has no owner to match by)' };
    if (ws.length) L.push(`why the rule picked it: ${why[st.pick_why] ?? st.pick_why}   (document size: at least ${st.thresholds?.document_px?.[0]}x${st.thresholds?.document_px?.[1]}; tiny: under ${st.thresholds?.tiny_px} px; both in ${st.thresholds?.unit ?? 'pixels'})`);
    for (const w of ws.filter(x => x.skipped)) L.push(`  skipped (${w.skipped === 'tiny' ? 'tiny' : 'bubble-sized'}): id ${w.id}  size ${w.size[0]}x${w.size[1]}  title length ${w.title_len}${w.skipped === 'bubble-sized' ? '  (an untitled helper window such as a text-input bubble)' : ''}`);
  }
  const r = rep.resolved ?? {};
  L.push(r.why ? `front window as the rule reads it: unreadable — ${r.why}   (keys and text would be refused)` : `front window as the rule reads it: ${r.app}, id ${r.id ?? 'none'}, title length ${r.title_len} hash ${r.title_hash}`);
  if (!memo) L.push('scan memo: none (no scan has been remembered in this home): sameWindow(front, look) is not computed');
  else {
    const look = lookOfMemo(memo); const lid = memo.look?.id as string | undefined;
    const kind = (id?: string) => /^([a-z][a-z0-9]{0,7}):/.exec(id ?? '')?.[1];
    L.push(`scan memo: state ${memo.state_id ?? '?'}, level ${memo.level}, look application ${look?.app ?? '?'}, look id ${lid ?? 'none'}${lid && !kind(lid) ? ' (a bare id of an older memo: not comparable)' : ''} (kind ${kind(lid) ?? 'none'}), look title ${look?.title ? `length ${look.title.length}, hash ${titleHash(look.title)}` : 'none'}`);
    if (r.why || !look) L.push('sameWindow(front, look): not computed (front or look unknown)');
    else {
      const front: Ident = { app: r.app, ...(r.id ? { id: r.id } : {}), ...(r.title_len ? { th: r.title_hash } : {}) };
      const lk: Ident = { ...look, ...(look.title ? { th: titleHash(look.title) } : {}) };
      const c = compareWindows(front, lk);
      L.push(`sameWindow(front, look): ${c.same}   by ${c.by === 'ids' ? `ids (${kind(front.id)} = ${kind(lk.id)}: ${front.id} ${c.same ? '==' : '!='} ${lk.id})` : c.by === 'title' ? `application + title hash${front.id && lk.id ? ` (the ids are of different kinds: ${kind(front.id)} / ${kind(lk.id)})` : front.id || lk.id ? ' (one side has no id)' : ' (neither side has an id)'}` : 'application only (a title is unknown on one side)'}`);
    }
  }
  return L;
}

export async function runGuardsCli(argv: string[], deps: GuardsCliDeps = {}): Promise<number | null> {
  const cmd = argv[0];
  // with NEXUS_DESKTOP_CORE set, a missing core or a mistyped value is one sentence and exit 2 (as the server's start), not a stack trace
  const make = (home: string): ReturnType<typeof createDesktop> | null => {
    try { return (deps.create ?? createDesktop)({ mode: desktopMode() ?? 'real', home }); }
    catch (e) { if (!process.env.NEXUS_DESKTOP_CORE) throw e; process.stderr.write(`${(e as Error).message}\n`); return null; }
  };
  // rc4: `nexus-desktop doctor --front` — what the keys-and-text rule sees right now (the front window by each source, the windows of the front application, the remembered scan's look and how they compare). Read-only. It is answered here, before
  // the permission doctor of permissions-cli.ts, which keeps `doctor` with no `--front`.
  if (cmd === 'doctor' && argv.includes('--front')) {
    const home = process.env.NEXUS_BROWSER_HOME ?? path.join(os.homedir(), '.nexus-cortex', 'browser');
    const d = make(home); if (!d) return 2;
    try {
      const r = await d.handle({ action: 'verb_front_report', screenshot: false });
      if (r.isError) { process.stdout.write(r.content.map((c: any) => c.text).filter(Boolean).join('\n') + '\n'); return 1; }
      let memo: any = null; try { memo = JSON.parse(fs.readFileSync(path.join(home, 'last-verb-scan.json'), 'utf8')); } catch { /* none */ }
      process.stdout.write(frontReportLines(JSON.parse(String(r.content.find((c: any) => c.type === 'text')?.text ?? '{}')), memo).join('\n') + '\n'); return 0;
    } finally { await d.close(); }
  }
  if (cmd === 'panic') {
    if (argv.includes('--help') || argv.includes('-h')) { process.stdout.write('nexus-desktop panic [--for MINUTES] [--kill-legacy]   write the per-user stop file (every desktop server of this user stops acting, and a newly started one too), stop every registered nexus-desktop server by exact process identity, list the ones that predate the registry' + '\n'); return 0; }
    const envStop = process.env.NEXUS_DESKTOP_STOP_FILE; const shared = envStop && envStop !== 'home' ? envStop : defaultSharedStop();
    const homes = new Set([path.join(os.homedir(), '.nexus-cortex', 'browser'), ...(process.env.NEXUS_BROWSER_HOME ? [process.env.NEXUS_BROWSER_HOME] : [])]);
    return runPanic(argv, { sharedStop: shared, extraStopFiles: [...homes].map(h => path.join(h, 'DESKTOP_STOP')) });
  }
  if (cmd === 'cleanup') {
    if (argv.includes('--help') || argv.includes('-h') || !(argv.includes('--dry-run') || argv.includes('--close'))) { process.stdout.write('nexus-desktop cleanup --dry-run | --close   list / close exactly the windows this server opened (the cleanup ledger), without saving; never any other window' + '\n'); return argv.includes('--help') || argv.includes('-h') ? 0 : 2; }
    const home = process.env.NEXUS_BROWSER_HOME ?? path.join(os.homedir(), '.nexus-cortex', 'browser');
    const d = make(home); if (!d) return 2;
    try { const r = await d.handle({ action: 'cleanup', op: argv.includes('--close') ? 'close' : 'list' }); process.stdout.write(r.content.map((c: any) => c.text).filter(Boolean).join('\n') + '\n'); return r.isError ? 1 : 0; }
    finally { await d.close(); }
  }
  // 0.14.0: `nexus-desktop windows` prints the window list through the same permission policy as the tool. Before this, `windows` was not a verb: the word started the stdio server (a banner, then nothing).
  // A listing that is refused (unattended, Accessibility not known) prints text that starts with "windows: not permitted —" and exits 1; a list that cannot be read at all is an error (exit 1) too; "(no windows — …)" (exit 0) only when Accessibility answered for every app.
  if (cmd === 'windows') {
    if (argv.includes('--help') || argv.includes('-h')) { process.stdout.write('nexus-desktop windows   print the open windows (app, title, position). Exit 1 and a text starting "windows: not permitted —" when the list may not be read (unattended, Accessibility not granted): run nexus-desktop setup-permissions once at the keyboard. Exit 1 and an error text when it cannot be read; "(no windows — …)" only when every app answered. Needs Accessibility only' + '\n'); return 0; }
    const home = process.env.NEXUS_BROWSER_HOME ?? path.join(os.homedir(), '.nexus-cortex', 'browser');
    const d = make(home); if (!d) return 2;
    try { const r = await d.handle({ action: 'windows' }); process.stdout.write(r.content.map((c: any) => c.text).filter(Boolean).join('\n') + '\n'); return r.isError ? 1 : 0; }
    finally { await d.close(); }
  }
  return null;
}

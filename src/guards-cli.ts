// guards-cli.ts — `nexus-desktop panic [--for MINUTES] [--kill-legacy]` and `nexus-desktop cleanup --dry-run | --close` (rc2; see guards.ts), and `nexus-desktop windows` (0.14.0: read the window list).
import os from 'node:os';
import path from 'node:path';
import { createDesktop, desktopMode } from './desktop.js';
import { defaultSharedStop, runPanic } from './guards.js';

export interface GuardsCliDeps { create?: typeof createDesktop }

export async function runGuardsCli(argv: string[], deps: GuardsCliDeps = {}): Promise<number | null> {
  const cmd = argv[0];
  if (cmd === 'panic') {
    if (argv.includes('--help') || argv.includes('-h')) { process.stdout.write('nexus-desktop panic [--for MINUTES] [--kill-legacy]   write the per-user stop file (every desktop server of this user stops acting, and a newly started one too), stop every registered nexus-desktop server by exact process identity, list the ones that predate the registry' + '\n'); return 0; }
    const envStop = process.env.NEXUS_DESKTOP_STOP_FILE; const shared = envStop && envStop !== 'home' ? envStop : defaultSharedStop();
    const homes = new Set([path.join(os.homedir(), '.nexus-cortex', 'browser'), ...(process.env.NEXUS_BROWSER_HOME ? [process.env.NEXUS_BROWSER_HOME] : [])]);
    return runPanic(argv, { sharedStop: shared, extraStopFiles: [...homes].map(h => path.join(h, 'DESKTOP_STOP')) });
  }
  if (cmd === 'cleanup') {
    if (argv.includes('--help') || argv.includes('-h') || !(argv.includes('--dry-run') || argv.includes('--close'))) { process.stdout.write('nexus-desktop cleanup --dry-run | --close   list / close exactly the windows this server opened (the cleanup ledger), without saving; never any other window' + '\n'); return argv.includes('--help') || argv.includes('-h') ? 0 : 2; }
    const home = process.env.NEXUS_BROWSER_HOME ?? path.join(os.homedir(), '.nexus-cortex', 'browser');
    const d = (deps.create ?? createDesktop)({ mode: desktopMode() ?? 'real', home });
    try { const r = await d.handle({ action: 'cleanup', op: argv.includes('--close') ? 'close' : 'list' }); process.stdout.write(r.content.map((c: any) => c.text).filter(Boolean).join('\n') + '\n'); return r.isError ? 1 : 0; }
    finally { await d.close(); }
  }
  // 0.14.0: `nexus-desktop windows` prints the window list through the same permission policy as the tool. Before this, `windows` was not a verb: the word started the stdio server (a banner, then nothing).
  // A listing that is refused (unattended, Accessibility not known) prints text that starts with "windows: not permitted —" and exits 1; a list that cannot be read at all is an error (exit 1) too; "(no windows — …)" (exit 0) only when Accessibility answered for every app.
  if (cmd === 'windows') {
    if (argv.includes('--help') || argv.includes('-h')) { process.stdout.write('nexus-desktop windows   print the open windows (app, title, position). Exit 1 and a text starting "windows: not permitted —" when the list may not be read (unattended, Accessibility not granted): run nexus-desktop setup-permissions once at the keyboard. Exit 1 and an error text when it cannot be read; "(no windows — …)" only when every app answered. Needs Accessibility only' + '\n'); return 0; }
    const home = process.env.NEXUS_BROWSER_HOME ?? path.join(os.homedir(), '.nexus-cortex', 'browser');
    const d = (deps.create ?? createDesktop)({ mode: desktopMode() ?? 'real', home });
    try { const r = await d.handle({ action: 'windows' }); process.stdout.write(r.content.map((c: any) => c.text).filter(Boolean).join('\n') + '\n'); return r.isError ? 1 : 0; }
    finally { await d.close(); }
  }
  return null;
}

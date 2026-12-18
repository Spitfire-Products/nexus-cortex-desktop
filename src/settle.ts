// settle.ts — adaptive settle (0.14). After an action that returns a screenshot the tool used to sleep a fixed 600 ms. This polls a CHEAP
// screen hash instead and returns as soon as the screen has changed and then held still, or never changed within a short quiet window.
// Pure: the hash, the clock and the sleep are injected, so the fixtures (a screen that repaints at a known delay) drive it deterministically.
//
// The algorithm, given `base` = the hash taken just BEFORE the action:
//   poll every `intervalMs` (first poll after `firstPollMs`). A poll whose hash differs from the previous one marks the screen as CHANGED and
//   resets the stable counter. Return when
//     - CHANGED, the hash was the same for `stablePolls` consecutive polls and `minMs` have passed -> 'stable'   (the usual case)
//     - never CHANGED and `quietMs` elapsed                                                        -> 'quiet'    (nothing visible happened)
//     - `capMs` elapsed whatever the state                                                         -> 'cap'      (still animating: today's 600 ms bound)
//   The honest limit: a screen that is silent for longer than `quietMs` and THEN repaints (a slow network call, a delayed timer) is returned
//   un-repainted, where the fixed 600 ms wait would have caught it up to 600 ms. That window is (quietMs, 600): measured in test/settle.mjs and
//   test/speed; lever NEXUS_DESKTOP_SETTLE=fixed restores the old behaviour; settle_ms:N always means "wait exactly N ms".

export interface SettleIO { hash(): Promise<string>; sleep(ms: number): Promise<void>; now(): number }
export interface SettleOpts { baseline?: string; /** the region being watched is not the one the baseline was taken over: treat the screen as already changed and wait for it to hold still */ startChanged?: boolean; firstPollMs?: number; intervalMs?: number; stablePolls?: number; quietMs?: number; capMs?: number; minMs?: number }
export type SettleOutcome = 'stable' | 'quiet' | 'cap';
export interface SettleResult { outcome: SettleOutcome; ms: number; polls: number; changed: boolean; /** the last hash seen */ hash: string; /** every distinct hash seen (the baseline included): a screen that flips between two states (a blinking caret) is not a new state */ seen: string[] }

export const SETTLE_DEFAULTS = { firstPollMs: 50, intervalMs: 40, stablePolls: 3, quietMs: 475, capMs: 600, minMs: 200 } as const;   // chosen from test/speed/settle-sweep.mjs (README: Adaptive settle)

/** Read the settle levers from an environment: NEXUS_DESKTOP_SETTLE=adaptive|fixed, and the numeric knobs. */
/** Per-platform default (rc2, field 12-17 on macOS 15 / Retina): `fixed` on macOS and Windows, `adaptive` on Linux. macOS: the cheap hash cost 148-189 ms there (no gain over the old
 *  150 ms signature) and the real desktop is never globally still, so adaptive hit its cap on every action; Windows: the backend has not run on Windows yet and the hash cost there is
 *  unmeasured, so the old fixed wait stays the default until a field run says otherwise. NEXUS_DESKTOP_SETTLE=adaptive|fixed overrides on every platform. */
export function defaultSettleMode(platform: string = process.platform): 'adaptive' | 'fixed' { return platform === 'linux' ? 'adaptive' : 'fixed'; }
export function settleConfig(env: Record<string, string | undefined> = process.env, platform: string = process.platform): { mode: 'adaptive' | 'fixed'; opts: Required<Omit<SettleOpts, 'baseline' | 'startChanged'>> } {
  const v = (env.NEXUS_DESKTOP_SETTLE ?? '').trim().toLowerCase();
  const mode = v === 'fixed' ? 'fixed' : v === 'adaptive' ? 'adaptive' : defaultSettleMode(platform);
  const num = (k: string, d: number, lo: number, hi: number) => { const x = Number(env[k]); return Number.isFinite(x) && env[k] !== undefined && env[k] !== '' ? Math.min(hi, Math.max(lo, x)) : d; };
  return { mode, opts: {
    firstPollMs: num('NEXUS_DESKTOP_SETTLE_FIRST_MS', SETTLE_DEFAULTS.firstPollMs, 0, 2000),
    intervalMs: num('NEXUS_DESKTOP_SETTLE_POLL_MS', SETTLE_DEFAULTS.intervalMs, 10, 1000),
    stablePolls: Math.round(num('NEXUS_DESKTOP_SETTLE_STABLE_POLLS', SETTLE_DEFAULTS.stablePolls, 1, 10)),
    quietMs: num('NEXUS_DESKTOP_SETTLE_QUIET_MS', SETTLE_DEFAULTS.quietMs, 0, 5000),
    capMs: num('NEXUS_DESKTOP_SETTLE_CAP_MS', SETTLE_DEFAULTS.capMs, 0, 5000),
    minMs: num('NEXUS_DESKTOP_SETTLE_MIN_MS', SETTLE_DEFAULTS.minMs, 0, 5000),
  } };
}

export async function adaptiveSettle(io: SettleIO, o: SettleOpts = {}): Promise<SettleResult> {
  const c = { ...SETTLE_DEFAULTS, ...o };
  const t0 = io.now();
  let last = o.baseline ?? await io.hash();
  const seen = new Set<string>([last]); const res = (outcome: SettleOutcome, ms: number, changed: boolean, polls: number): SettleResult => ({ outcome, ms, polls, changed, hash: last, seen: [...seen] });
  let changed = !!o.startChanged, stable = 0, polls = 0;
  let wait = c.firstPollMs;
  for (;;) {
    const elapsed = io.now() - t0;
    if (elapsed >= c.capMs) return res('cap', elapsed, changed, polls);
    await io.sleep(Math.max(0, Math.min(wait, c.capMs - elapsed)));
    wait = c.intervalMs;
    const h = await io.hash(); polls++;
    // rc2: a state NOT seen before is a change; a return to a state already seen (a blinking caret flips between two) is not, so a caret in the watched region does not keep resetting the stable count
    if (!seen.has(h)) { changed = true; stable = 0; } else if (changed) stable++;
    seen.add(h); last = h;
    const now = io.now() - t0;
    if (changed && stable >= c.stablePolls && now >= c.minMs) return res('stable', now, changed, polls);
    if (!changed && now >= c.quietMs) return res('quiet', now, changed, polls);
  }
}

/** Wait until the hash differs from `base` (or the timeout). Used by wait_change / settle_until_change. Returns whether it changed. */
export async function waitForChange(io: SettleIO, base: string, timeoutMs: number, intervalMs = 60): Promise<{ changed: boolean; ms: number; polls: number; hash: string }> {
  const t0 = io.now(); let polls = 0, h = base;
  for (;;) {
    const left = timeoutMs - (io.now() - t0);
    if (left <= 0) return { changed: false, ms: io.now() - t0, polls, hash: h };
    h = await io.hash(); polls++;
    if (h !== base) return { changed: true, ms: io.now() - t0, polls, hash: h };
    await io.sleep(Math.max(0, Math.min(intervalMs, timeoutMs - (io.now() - t0))));
  }
}

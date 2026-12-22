// src/settle.ts
var SETTLE_DEFAULTS = { firstPollMs: 50, intervalMs: 40, stablePolls: 3, quietMs: 475, capMs: 600, minMs: 200 };
function defaultSettleMode(platform = process.platform) {
  return platform === "linux" ? "adaptive" : "fixed";
}
function settleConfig(env = process.env, platform = process.platform) {
  const v = (env.NEXUS_DESKTOP_SETTLE ?? "").trim().toLowerCase();
  const mode = v === "fixed" ? "fixed" : v === "adaptive" ? "adaptive" : defaultSettleMode(platform);
  const num = (k, d, lo, hi) => {
    const x = Number(env[k]);
    return Number.isFinite(x) && env[k] !== void 0 && env[k] !== "" ? Math.min(hi, Math.max(lo, x)) : d;
  };
  return { mode, opts: {
    firstPollMs: num("NEXUS_DESKTOP_SETTLE_FIRST_MS", SETTLE_DEFAULTS.firstPollMs, 0, 2e3),
    intervalMs: num("NEXUS_DESKTOP_SETTLE_POLL_MS", SETTLE_DEFAULTS.intervalMs, 10, 1e3),
    stablePolls: Math.round(num("NEXUS_DESKTOP_SETTLE_STABLE_POLLS", SETTLE_DEFAULTS.stablePolls, 1, 10)),
    quietMs: num("NEXUS_DESKTOP_SETTLE_QUIET_MS", SETTLE_DEFAULTS.quietMs, 0, 5e3),
    capMs: num("NEXUS_DESKTOP_SETTLE_CAP_MS", SETTLE_DEFAULTS.capMs, 0, 5e3),
    minMs: num("NEXUS_DESKTOP_SETTLE_MIN_MS", SETTLE_DEFAULTS.minMs, 0, 5e3)
  } };
}
async function adaptiveSettle(io, o = {}) {
  const c = { ...SETTLE_DEFAULTS, ...o };
  const t0 = io.now();
  let last = o.baseline ?? await io.hash();
  const seen = /* @__PURE__ */ new Set([last]);
  const res = (outcome, ms, changed2, polls2) => ({ outcome, ms, polls: polls2, changed: changed2, hash: last, seen: [...seen] });
  let changed = !!o.startChanged, stable = 0, polls = 0;
  let wait = c.firstPollMs;
  for (; ; ) {
    const elapsed = io.now() - t0;
    if (elapsed >= c.capMs) return res("cap", elapsed, changed, polls);
    await io.sleep(Math.max(0, Math.min(wait, c.capMs - elapsed)));
    wait = c.intervalMs;
    const h = await io.hash();
    polls++;
    if (!seen.has(h)) {
      changed = true;
      stable = 0;
    } else if (changed) stable++;
    seen.add(h);
    last = h;
    const now = io.now() - t0;
    if (changed && stable >= c.stablePolls && now >= c.minMs) return res("stable", now, changed, polls);
    if (!changed && now >= c.quietMs) return res("quiet", now, changed, polls);
  }
}
async function waitForChange(io, base, timeoutMs, intervalMs = 60) {
  const t0 = io.now();
  let polls = 0, h = base;
  for (; ; ) {
    const left = timeoutMs - (io.now() - t0);
    if (left <= 0) return { changed: false, ms: io.now() - t0, polls, hash: h };
    h = await io.hash();
    polls++;
    if (h !== base) return { changed: true, ms: io.now() - t0, polls, hash: h };
    await io.sleep(Math.max(0, Math.min(intervalMs, timeoutMs - (io.now() - t0))));
  }
}

export {
  SETTLE_DEFAULTS,
  defaultSettleMode,
  settleConfig,
  adaptiveSettle,
  waitForChange
};
//# sourceMappingURL=chunk-MUISJ7NA.js.map

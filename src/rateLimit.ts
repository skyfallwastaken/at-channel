export const PING_LIMITS = [
  { windowMs: 60_000, max: 5, label: "minute" },
  { windowMs: 60 * 60_000, max: 15, label: "hour" },
  { windowMs: 24 * 60 * 60_000, max: 40, label: "day" },
] as const;

const DAY_MS = PING_LIMITS[PING_LIMITS.length - 1].windowMs;

export type PingSlot =
  | { ok: true; release: () => void }
  | { ok: false; retryAfterMs: number; label: string };

export function createPingLimiter(
  loadRecent: (userId: string, sinceMs: number) => Promise<number[]>,
  now: () => number = Date.now,
) {
  const attempts = new Map<string, number[]>();
  const loading = new Map<string, Promise<void>>();

  const ensureLoaded = (userId: string) => {
    let p = loading.get(userId);
    if (!p) {
      p = loadRecent(userId, now() - DAY_MS)
        .then((times) => {
          attempts.set(userId, [...times, ...(attempts.get(userId) ?? [])]);
        })
        .catch(() => {
          loading.delete(userId);
        });
      loading.set(userId, p);
    }
    return p;
  };

  return async (userId: string, { peek = false } = {}): Promise<PingSlot> => {
    await ensureLoaded(userId);
    const t = now();
    const times = (attempts.get(userId) ?? []).filter((x) => x > t - DAY_MS);
    attempts.set(userId, times);
    for (const { windowMs, max, label } of PING_LIMITS) {
      const inWindow = times.filter((x) => x > t - windowMs);
      if (inWindow.length >= max) {
        return {
          ok: false,
          retryAfterMs:
            inWindow.sort((a, b) => a - b)[inWindow.length - max]! +
            windowMs -
            t,
          label,
        };
      }
    }
    if (peek) return { ok: true, release: () => {} };
    times.push(t);
    let released = false;
    return {
      ok: true,
      release: () => {
        if (released) return;
        released = true;
        const list = attempts.get(userId) ?? [];
        const i = list.indexOf(t);
        if (i >= 0) list.splice(i, 1);
      },
    };
  };
}

export function rateLimitMessage(retryAfterMs: number, label: string) {
  const mins = Math.max(1, Math.ceil(retryAfterMs / 60_000));
  const wait =
    mins >= 120
      ? `${Math.ceil(mins / 60)} hours`
      : `${mins} minute${mins === 1 ? "" : "s"}`;
  const max = PING_LIMITS.find((l) => l.label === label)?.max;
  return `:tw_warning: *Slow down!* You can send ${max} pings per ${label}. Try again in ${wait}.`;
}

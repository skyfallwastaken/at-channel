import { test, expect } from "bun:test";
import { createPingLimiter } from "./rateLimit";

const clock = (start = 1_000_000_000_000) => {
  let t = start;
  return { now: () => t, advance: (ms: number) => { t += ms; } };
};

test("a burst is cut off at the per-minute limit, even when concurrent", async () => {
  const c = clock();
  const take = createPingLimiter(async () => [], c.now);
  const results = await Promise.all(Array.from({ length: 20 }, () => take("U1")));
  expect(results.filter((r) => r.ok).length).toBe(5);
  const denied = results.find((r) => !r.ok);
  expect(denied).toMatchObject({ ok: false, label: "minute", retryAfterMs: 60_000 });
  expect((await take("U2")).ok).toBe(true); // others unaffected
});

test("hourly and daily limits apply across minutes", async () => {
  const c = clock();
  const take = createPingLimiter(async () => [], c.now);
  for (let i = 0; i < 15; i++) {
    expect((await take("U1")).ok).toBe(true);
    c.advance(61_000);
  }
  expect(await take("U1")).toMatchObject({ ok: false, label: "hour" });
});

test("loads earlier pings so a restart doesn't reset limits", async () => {
  const c = clock();
  const recent = Array.from({ length: 40 }, (_, i) => c.now() - (i + 1) * 3_600_000 / 2);
  const take = createPingLimiter(async () => recent.filter((t) => t > c.now() - 86_400_000), c.now);
  expect(await take("U1")).toMatchObject({ ok: false, label: "day" });
});

test("release gives back an unused slot; peek never takes one", async () => {
  const c = clock();
  const take = createPingLimiter(async () => [], c.now);
  for (let i = 0; i < 10; i++) expect((await take("U1", { peek: true })).ok).toBe(true);
  const slots = await Promise.all(Array.from({ length: 5 }, () => take("U1")));
  expect((await take("U1")).ok).toBe(false);
  slots[0]!.ok && slots[0]!.release();
  expect((await take("U1")).ok).toBe(true);
});

test("retry time waits until enough pings age out, not just the oldest", async () => {
  const c = clock();
  const hour = 3_600_000;
  const recent = [c.now() - 20 * hour, ...Array.from({ length: 100 }, (_, i) => c.now() - 2 * hour - i)];
  const take = createPingLimiter(async () => recent, c.now);
  const r = await take("U1");
  expect(r).toMatchObject({ ok: false, label: "day" });
  expect(!r.ok && r.retryAfterMs).toBeGreaterThan(21 * hour);
});

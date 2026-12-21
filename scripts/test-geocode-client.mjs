// Run: node --test scripts/test-geocode-client.mjs   (Node >= 22.6 needs
// --experimental-strip-types; Node >= 23.6 strips types by default.)
import test from "node:test";
import assert from "node:assert/strict";
import {
  RateLimitedQueue, Superseded, QueryCache, parseGeocodeConfig,
  searchCacheKey, reverseCacheKey, MIN_INTERVAL_MS, DEFAULT_BASE_URL,
} from "../src/lib/geocodeClient.ts";

function fakeClock() {
  let t = 0;
  return {
    now: () => t,
    sleep: async (ms) => { t += ms; },
  };
}

test("starts are >= 1s apart and never concurrent", async () => {
  const clock = fakeClock();
  const q = new RateLimitedQueue(MIN_INTERVAL_MS, clock);
  const starts = []; let active = 0, maxActive = 0;
  const job = () => q.enqueue(async () => {
    starts.push(clock.now()); active++; maxActive = Math.max(maxActive, active);
    await Promise.resolve(); active--;
  });
  await Promise.all([job(), job(), job(), job(), job()]);
  assert.equal(maxActive, 1);
  for (let i = 1; i < starts.length; i++) assert.ok(starts[i] - starts[i - 1] >= 1000);
});

test("a newer search replaces a waiting one in the same slot", async () => {
  const clock = fakeClock();
  const q = new RateLimitedQueue(MIN_INTERVAL_MS, clock);
  const ran = [];
  const first = q.enqueue(async () => ran.push("a"), "search"); // starts at once
  const b = q.enqueue(async () => ran.push("b"), "search");
  const c = q.enqueue(async () => ran.push("c"), "search");
  const reverse = q.enqueue(async () => ran.push("rev"));
  await first;
  await assert.rejects(b, Superseded);
  await c; await reverse;
  assert.deepEqual(ran, ["a", "c", "rev"]);
});

test("a failing task does not stall the queue", async () => {
  const q = new RateLimitedQueue(10, fakeClock());
  const bad = q.enqueue(async () => { throw new Error("x"); });
  const good = q.enqueue(async () => 42);
  await assert.rejects(bad);
  assert.equal(await good, 42);
});

test("cache is LRU and keys normalise", () => {
  const c = new QueryCache(2);
  c.set("a", 1); c.set("b", 2); c.get("a"); c.set("c", 3);
  assert.equal(c.get("b"), undefined);
  assert.equal(c.get("a"), 1);
  assert.equal(searchCacheKey("  Café   Tbilisi "), "café tbilisi");
  assert.notEqual(reverseCacheKey(41.71511, 44.82711), reverseCacheKey(41.7151, 44.8271));
});

test("remote config validation", () => {
  assert.deepEqual(parseGeocodeConfig({ enabled: false }), { enabled: false, baseUrl: DEFAULT_BASE_URL });
  assert.deepEqual(parseGeocodeConfig({ enabled: true, baseUrl: "https://geo.example.com/nom/" }),
    { enabled: true, baseUrl: "https://geo.example.com/nom" });
  for (const bad of [null, "x", {}, { enabled: "yes" }, { enabled: true, baseUrl: "http://x.com" }, { enabled: true, baseUrl: 5 }])
    assert.equal(parseGeocodeConfig(bad), null);
});

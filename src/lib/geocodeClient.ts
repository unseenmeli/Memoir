/**
 * Policy-facing core of the Nominatim client. Deliberately free of React,
 * React Native and every other import so it can be unit-tested under plain
 * Node (see scripts/test-geocode-client.mjs). places.ts wires it to the app.
 *
 * Built around https://operations.osmfoundation.org/policies/nominatim/ :
 *  - no client-side autocomplete: callers search on an explicit user action,
 *    never per keystroke (enforced in find.tsx, not here);
 *  - at most 1 request/second for the WHOLE app, shared by place search and
 *    reverse geocoding (one queue, spaced >= MIN_INTERVAL_MS apart, one at a
 *    time);
 *  - identical queries are cached so the same request is never repeated;
 *  - the service can be switched off or re-pointed without an app update via
 *    a small remote config (see parseGeocodeConfig).
 */

export const DEFAULT_BASE_URL = "https://nominatim.openstreetmap.org";
/** Policy maximum is 1 req/s; the margin absorbs timer and clock jitter. */
export const MIN_INTERVAL_MS = 1100;

export type GeocodeConfig = {
  enabled: boolean;
  /** https origin (optionally with a path prefix) of a Nominatim-compatible API. */
  baseUrl: string;
};

export const DEFAULT_CONFIG: GeocodeConfig = {
  enabled: true,
  baseUrl: DEFAULT_BASE_URL,
};

/**
 * Validates the remote switch file: `{ "enabled": boolean, "baseUrl": "https://…" }`.
 * Anything malformed yields null so callers keep the last good config instead
 * of trusting a half-written file. Only https is accepted.
 */
export function parseGeocodeConfig(raw: unknown): GeocodeConfig | null {
  if (!raw || typeof raw !== "object") return null;
  const { enabled, baseUrl } = raw as Record<string, unknown>;
  if (typeof enabled !== "boolean") return null;
  let base = DEFAULT_BASE_URL;
  if (baseUrl !== undefined) {
    if (typeof baseUrl !== "string" || !/^https:\/\/[^\s]+$/i.test(baseUrl)) {
      return null;
    }
    base = baseUrl.replace(/\/+$/, "");
  }
  return { enabled, baseUrl: base };
}

type Task<T> = {
  run: () => Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
  /** Replaced (rejected with Superseded) if a newer task shares its slot. */
  slot?: string;
};

export class Superseded extends Error {
  constructor() {
    super("superseded by a newer request");
  }
}

export type Clock = {
  now: () => number;
  sleep: (ms: number) => Promise<void>;
};

const realClock: Clock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
};

/**
 * Serial queue that starts at most one task per `intervalMs`, measured from
 * the previous task's START, and never runs two at once. A task queued with a
 * `slot` replaces any task still waiting in the same slot, so a user who
 * submits several searches in a row costs one request, not several.
 */
export class RateLimitedQueue {
  private pending: Task<unknown>[] = [];
  private draining = false;
  private lastStart = -Infinity;

  private readonly intervalMs: number;
  private readonly clock: Clock;

  // No parameter properties: keeps the file loadable by Node's type stripping.
  constructor(intervalMs = MIN_INTERVAL_MS, clock: Clock = realClock) {
    this.intervalMs = intervalMs;
    this.clock = clock;
  }

  enqueue<T>(run: () => Promise<T>, slot?: string): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      if (slot) {
        this.pending = this.pending.filter((t) => {
          if (t.slot !== slot) return true;
          t.reject(new Superseded());
          return false;
        });
      }
      this.pending.push({ run, resolve, reject, slot } as Task<unknown>);
      void this.drain();
    });
  }

  private async drain() {
    if (this.draining) return;
    this.draining = true;
    try {
      while (this.pending.length) {
        const wait = this.lastStart + this.intervalMs - this.clock.now();
        if (wait > 0) await this.clock.sleep(wait);
        const task = this.pending.shift();
        if (!task) continue;
        this.lastStart = this.clock.now();
        try {
          task.resolve(await task.run());
        } catch (error) {
          task.reject(error);
        }
      }
    } finally {
      this.draining = false;
    }
  }
}

/** Small LRU so repeating a query never repeats the request. */
export class QueryCache<V> {
  private map = new Map<string, V>();
  private readonly max: number;

  constructor(max = 100) {
    this.max = max;
  }

  get(key: string): V | undefined {
    const hit = this.map.get(key);
    if (hit === undefined) return undefined;
    this.map.delete(key);
    this.map.set(key, hit);
    return hit;
  }

  set(key: string, value: V) {
    this.map.delete(key);
    this.map.set(key, value);
    if (this.map.size > this.max) {
      this.map.delete(this.map.keys().next().value as string);
    }
  }
}

export function searchCacheKey(query: string): string {
  return query.trim().replace(/\s+/g, " ").toLowerCase();
}

/** Exact coordinates avoid crossing borders for "which country", and repeat taps hit the cache. */
export function reverseCacheKey(lat: number, lon: number): string {
  return `${lat},${lon}`;
}

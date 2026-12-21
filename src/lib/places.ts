import { supabase } from "./supabase";
import { QueryCache, RateLimitedQueue, reverseCacheKey } from "./geocodeClient";

// Local coalescing only; the proxy coordinates the shared provider limit.
const queue = new RateLimitedQueue();
const reverseCache = new QueryCache<string | null>();
const reverseInFlight = new Map<string, Promise<string | null>>();
type NominatimHit = { address?: { country_code?: string } };

const REVERSE_TIMEOUT_MS = 16000;

/**
 * Resolves which country a coordinate sits in (ISO 3166-1 alpha-2, uppercase).
 *
 * This is the only honest source for a pin's country: the viewer's IP tells
 * you where the *phone* is, which stamps every pin someone drops abroad with
 * their home country. `zoom=3` asks Nominatim for the country-level answer
 * only, which is the cheapest response it can build.
 *
 * Triggered by the user saving a pin, uses the shared proxy,
 * and is cached by exact coordinates. Best-effort like everything else here —
 * offline, slow, switched off or blocked all come back as null rather than
 * throwing, because a missing country costs a search ranking boost and a
 * profile stat, never a save.
 */
export async function reverseGeocodeCountry(
  latitude: number,
  longitude: number,
): Promise<string | null> {
  const key = reverseCacheKey(latitude, longitude);
  const cached = reverseCache.get(key);
  if (cached !== undefined) return cached;
  const pending = reverseInFlight.get(key);
  if (pending) return pending;

  const lookup = (async () => {
    try {
      const code = await queue.enqueue(async () => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), REVERSE_TIMEOUT_MS);
        try {
          const { data, error } = await supabase.functions.invoke<Pick<NominatimHit, "address">>("geocode", {
          body: { kind: "reverse", lat: latitude, lon: longitude },
          signal: controller.signal,
        });
        if (error || data == null) throw error ?? new Error("Invalid geocode response");
        return (data.address?.country_code ?? "").toUpperCase();
      } finally {
          clearTimeout(timer);
        }
      });
      // A pin in the middle of the ocean has no country, and that's a valid
      // (cacheable) answer — the column is nullable precisely for it.
      const result = /^[A-Z]{2}$/.test(code) ? code : null;
      reverseCache.set(key, result);
      return result;
    } catch {
      return null; // network errors are not cached, so a later save retries
    } finally {
      reverseInFlight.delete(key);
    }
  })();
  reverseInFlight.set(key, lookup);
  return lookup;
}

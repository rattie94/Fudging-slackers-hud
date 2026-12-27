interface ServerCacheEntry<T> {
  value: T;
  fetchedAtMs: number;
}

const inFlight = new Map<string, Promise<unknown>>();
const cache = new Map<string, ServerCacheEntry<unknown>>();

export function clearServerRefreshCache(): void {
  inFlight.clear();
  cache.clear();
}

/**
 * Shared server-side request deduplication and short TTL cache so multiple
 * open HUD windows never trigger redundant upstream Zwift API calls.
 */
export async function deduplicatedServerFetch<T>(
  key: string,
  fetcher: () => Promise<T>,
  options: { ttlMs?: number; force?: boolean; nowMs?: number } = {}
): Promise<T> {
  const now = options.nowMs ?? Date.now();
  const ttlMs = options.ttlMs ?? 10000;

  if (!options.force) {
    const cached = cache.get(key) as ServerCacheEntry<T> | undefined;
    if (cached && now - cached.fetchedAtMs < ttlMs) {
      return cached.value;
    }
  }

  const pending = inFlight.get(key) as Promise<T> | undefined;
  if (pending) {
    return pending;
  }

  const promise = (async () => {
    try {
      const value = await fetcher();
      cache.set(key, { value, fetchedAtMs: Date.now() });
      return value;
    } finally {
      inFlight.delete(key);
    }
  })();

  inFlight.set(key, promise);
  return promise;
}

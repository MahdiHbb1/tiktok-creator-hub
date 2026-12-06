interface CacheEntry {
  data: unknown;
  ts: number;
}

const DEFAULT_TTL_MS = 30_000;
const store = new Map<string, CacheEntry>();
let testCacheEnabled = false;

function isCacheBypassedInTestEnv(): boolean {
  if (testCacheEnabled) {
    return false;
  }
  return (
    typeof process !== 'undefined' &&
    (process.env.VITEST === 'true' || process.env.NODE_ENV === 'test')
  );
}

/**
 * Enables in-memory SWR cache explicitly inside dedicated cache unit tests while
 * keeping component/integration tests completely isolated by default.
 */
export function enableClientCacheForTests(enabled: boolean): void {
  testCacheEnabled = enabled;
  if (!enabled) {
    store.clear();
  }
}

export function getCachedJson<T>(
  key: string,
  maxAgeMs: number = DEFAULT_TTL_MS,
): T | null {
  if (isCacheBypassedInTestEnv()) {
    return null;
  }
  const entry = store.get(key);
  if (!entry) {
    return null;
  }
  if (Date.now() - entry.ts > maxAgeMs) {
    store.delete(key);
    return null;
  }
  return entry.data as T;
}

export function setCachedJson<T>(key: string, data: T): void {
  if (isCacheBypassedInTestEnv()) {
    return;
  }
  store.set(key, { data, ts: Date.now() });
}

export function invalidateClientCache(prefix?: string): void {
  if (!prefix) {
    store.clear();
    return;
  }
  for (const key of store.keys()) {
    if (key.startsWith(prefix)) {
      store.delete(key);
    }
  }
}

export type ResourceKind = 'issuerProfile' | 'didDocument' | 'credentialSchema';

const RESOURCE_KINDS: ResourceKind[] = ['issuerProfile', 'didDocument', 'credentialSchema'];

export interface ResourceCacheOptions {
  enabled?: boolean;
  ttlSeconds?: number;
  maxEntries?: number;
}

export interface ResourceCacheFilter {
  kind?: ResourceKind;
  // An issuer profile or credential schema URL, or a DID for DID documents (cleared for every resolver).
  key?: string;
}

export interface ResourceCacheCounters {
  hit: number;
  miss: number;
  fill: number;
  evict: number;
  error: number;
}

export interface ResourceCacheStats {
  enabled: boolean;
  ttlSeconds: number;
  maxEntries: number;
  size: number;
  counters: Record<ResourceKind, ResourceCacheCounters>;
}

interface CacheEntry {
  kind: ResourceKind;
  value: unknown;
  expiresAt: number;
}

const DEFAULT_TTL_SECONDS = 300;
const DEFAULT_MAX_ENTRIES = 1000;

function emptyCounters (): Record<ResourceKind, ResourceCacheCounters> {
  return RESOURCE_KINDS.reduce((counters, kind) => ({
    ...counters,
    [kind]: { hit: 0, miss: 0, fill: 0, evict: 0, error: 0 }
  }), {}) as Record<ResourceKind, ResourceCacheCounters>;
}

function isPositiveInteger (value: unknown): value is number {
  return Number.isInteger(value) && (value as number) > 0;
}

function matches (cacheKey: string, { kind, key }: ResourceCacheFilter): boolean {
  const separator = cacheKey.indexOf('|');
  const entryKind = cacheKey.slice(0, separator);
  const entryKey = cacheKey.slice(separator + 1);
  if (kind && entryKind !== kind) {
    return false;
  }
  if (key === undefined) {
    return true;
  }
  // DID documents are cached per resolver (`${resolverUrl}/${did}`), so match on the DID itself.
  return entryKey === key || (entryKind === 'didDocument' && entryKey.endsWith(`/${key}`));
}

// In-memory, process-wide cache for resources that rarely change during verification.
// Off by default; a Map keeps insertion order, which serves as the least-recently-used order.
class ResourceCache {
  private enabled = false;
  private ttlSeconds = DEFAULT_TTL_SECONDS;
  private maxEntries = DEFAULT_MAX_ENTRIES;
  private readonly entries = new Map<string, CacheEntry>();
  // In-flight fetches are kept apart from the bounded entries, so eviction never drops one that others are waiting on.
  private readonly inflight = new Map<string, Promise<unknown>>();
  private counters = emptyCounters();

  configure (options: ResourceCacheOptions): void {
    if (typeof options.enabled === 'boolean') {
      this.enabled = options.enabled;
    }
    if (isPositiveInteger(options.ttlSeconds)) {
      this.ttlSeconds = options.ttlSeconds;
    }
    if (isPositiveInteger(options.maxEntries)) {
      this.maxEntries = options.maxEntries;
    }

    if (!this.enabled) {
      this.entries.clear();
      this.inflight.clear();
    }
    this.evictOverflow();
  }

  async getOrFetch<T>(kind: ResourceKind, key: string, fetcher: () => Promise<T>): Promise<T> {
    if (!this.enabled) {
      return await fetcher();
    }

    const cacheKey = `${kind}|${key}`;
    const cached = this.entries.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      this.counters[kind].hit++;
      this.entries.delete(cacheKey);
      this.entries.set(cacheKey, cached);
      return structuredClone(cached.value) as T;
    }
    if (cached) {
      this.entries.delete(cacheKey);
    }

    const inflight = this.inflight.get(cacheKey);
    if (inflight) {
      this.counters[kind].hit++;
      return structuredClone(await inflight) as T;
    }
    this.counters[kind].miss++;

    // Concurrent requests for the same resource wait on this one fetch.
    const pending = fetcher();
    this.inflight.set(cacheKey, pending);

    let value: T;
    let stillCurrent: boolean;
    try {
      value = await pending;
    } catch (e) {
      this.counters[kind].error++;
      throw e;
    } finally {
      // A clear, or turning the cache off, during the fetch untracks it; its result must not be stored then.
      stillCurrent = this.inflight.get(cacheKey) === pending;
      if (stillCurrent) {
        this.inflight.delete(cacheKey);
      }
    }

    if (stillCurrent && this.enabled && value != null) {
      this.entries.set(cacheKey, { kind, value, expiresAt: Date.now() + this.ttlSeconds * 1000 });
      this.counters[kind].fill++;
      this.evictOverflow();
    }

    return structuredClone(value);
  }

  clear (filter: ResourceCacheFilter = {}): void {
    for (const store of [this.entries, this.inflight] as Array<Map<string, unknown>>) {
      for (const cacheKey of [...store.keys()]) {
        if (matches(cacheKey, filter)) {
          store.delete(cacheKey);
        }
      }
    }
  }

  stats (): ResourceCacheStats {
    return {
      enabled: this.enabled,
      ttlSeconds: this.ttlSeconds,
      maxEntries: this.maxEntries,
      size: this.entries.size,
      counters: structuredClone(this.counters)
    };
  }

  reset (): void {
    this.enabled = false;
    this.ttlSeconds = DEFAULT_TTL_SECONDS;
    this.maxEntries = DEFAULT_MAX_ENTRIES;
    this.entries.clear();
    this.inflight.clear();
    this.counters = emptyCounters();
  }

  private evictOverflow (): void {
    while (this.entries.size > this.maxEntries) {
      const [oldestKey, oldest] = this.entries.entries().next().value as [string, CacheEntry];
      this.entries.delete(oldestKey);
      this.counters[oldest.kind].evict++;
    }
  }
}

const resourceCache = new ResourceCache();

export function configureResourceCache (options: ResourceCacheOptions): void {
  resourceCache.configure(options);
}

export function clearResourceCache (filter?: ResourceCacheFilter): void {
  resourceCache.clear(filter);
}

export function getResourceCacheStats (): ResourceCacheStats {
  return resourceCache.stats();
}

export default resourceCache;

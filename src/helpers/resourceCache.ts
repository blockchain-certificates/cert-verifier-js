export type ResourceKind = 'issuerProfile' | 'didDocument' | 'credentialSchema';

const RESOURCE_KINDS: ResourceKind[] = ['issuerProfile', 'didDocument', 'credentialSchema'];

export interface ResourceCacheOptions {
  enabled?: boolean;
  ttlSeconds?: number;
  maxEntries?: number;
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
  value?: unknown;
  pending?: Promise<unknown>;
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

// In-memory, process-wide cache for resources that rarely change during verification.
// Off by default; a Map keeps insertion order, which serves as the least-recently-used order.
class ResourceCache {
  private enabled = false;
  private ttlSeconds = DEFAULT_TTL_SECONDS;
  private maxEntries = DEFAULT_MAX_ENTRIES;
  private readonly entries = new Map<string, CacheEntry>();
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
    }
    this.evictOverflow();
  }

  async getOrFetch<T>(kind: ResourceKind, key: string, fetcher: () => Promise<T>): Promise<T> {
    if (!this.enabled) {
      return await fetcher();
    }

    const cacheKey = `${kind}|${key}`;
    const cached = this.entries.get(cacheKey);
    if (cached && (cached.pending || cached.expiresAt > Date.now())) {
      this.counters[kind].hit++;
      this.entries.delete(cacheKey);
      this.entries.set(cacheKey, cached);
      const value = cached.pending ? await cached.pending : cached.value;
      return structuredClone(value) as T;
    }

    if (cached) {
      this.entries.delete(cacheKey);
    }
    this.counters[kind].miss++;

    // Concurrent requests for the same resource wait on this one fetch.
    const pendingEntry: CacheEntry = { kind, pending: fetcher(), expiresAt: Infinity };
    this.entries.set(cacheKey, pendingEntry);
    this.evictOverflow();

    let value: T;
    try {
      value = await pendingEntry.pending as T;
    } catch (e) {
      if (this.entries.get(cacheKey) === pendingEntry) {
        this.entries.delete(cacheKey);
      }
      this.counters[kind].error++;
      throw e;
    }

    if (this.entries.get(cacheKey) === pendingEntry) {
      if (value == null) {
        this.entries.delete(cacheKey);
      } else {
        this.entries.set(cacheKey, { kind, value, expiresAt: Date.now() + this.ttlSeconds * 1000 });
        this.counters[kind].fill++;
      }
    }

    return structuredClone(value);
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

export function getResourceCacheStats (): ResourceCacheStats {
  return resourceCache.stats();
}

export default resourceCache;

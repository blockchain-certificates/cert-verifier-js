import { describe, it, expect, afterEach, vi } from 'vitest';
import resourceCache from '../../../src/helpers/resourceCache';
import { clearResourceCache } from '../../../src';

describe('resourceCache helper', function () {
  afterEach(function () {
    resourceCache.reset();
    vi.useRealTimers();
  });

  describe('given it is not enabled', function () {
    it('should fetch every time and count nothing', async function () {
      const fetcher = vi.fn(async () => ({ id: 'profile' }));

      await resourceCache.getOrFetch('issuerProfile', 'https://issuer.example/profile.json', fetcher);
      await resourceCache.getOrFetch('issuerProfile', 'https://issuer.example/profile.json', fetcher);

      expect(fetcher).toHaveBeenCalledTimes(2);
      expect(resourceCache.stats().enabled).toBe(false);
      expect(resourceCache.stats().counters.issuerProfile).toEqual({ hit: 0, miss: 0, fill: 0, evict: 0, error: 0 });
    });
  });

  describe('given it is enabled', function () {
    it('should fetch a resource once and serve it from the cache afterwards', async function () {
      resourceCache.configure({ enabled: true });
      const fetcher = vi.fn(async () => ({ id: 'profile' }));

      const first = await resourceCache.getOrFetch('issuerProfile', 'https://issuer.example/profile.json', fetcher);
      const second = await resourceCache.getOrFetch('issuerProfile', 'https://issuer.example/profile.json', fetcher);

      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(second).toEqual(first);
      expect(resourceCache.stats().counters.issuerProfile).toEqual({ hit: 1, miss: 1, fill: 1, evict: 0, error: 0 });
      expect(resourceCache.stats().size).toBe(1);
    });

    it('should return copies, so callers cannot alter the cached value', async function () {
      resourceCache.configure({ enabled: true });
      const fetcher = async (): Promise<any> => ({ id: 'profile', publicKey: [{ id: 'key-1' }] });

      const first = await resourceCache.getOrFetch('issuerProfile', 'https://issuer.example/profile.json', fetcher);
      first.publicKey.push({ id: 'tampered' });
      const second = await resourceCache.getOrFetch('issuerProfile', 'https://issuer.example/profile.json', fetcher);

      expect(second.publicKey).toEqual([{ id: 'key-1' }]);
    });

    it('should fetch again once the entry has expired', async function () {
      vi.useFakeTimers();
      resourceCache.configure({ enabled: true, ttlSeconds: 60 });
      const fetcher = vi.fn(async () => 'schema');

      await resourceCache.getOrFetch('credentialSchema', 'https://schema.example/schema.json', fetcher);
      vi.advanceTimersByTime(61 * 1000);
      await resourceCache.getOrFetch('credentialSchema', 'https://schema.example/schema.json', fetcher);

      expect(fetcher).toHaveBeenCalledTimes(2);
      expect(resourceCache.stats().counters.credentialSchema).toEqual({ hit: 0, miss: 2, fill: 2, evict: 0, error: 0 });
    });

    it('should evict the least recently used entry when full', async function () {
      resourceCache.configure({ enabled: true, maxEntries: 2 });
      const fetcher = vi.fn(async () => ({}));

      await resourceCache.getOrFetch('didDocument', 'a', fetcher);
      await resourceCache.getOrFetch('didDocument', 'b', fetcher);
      await resourceCache.getOrFetch('didDocument', 'a', fetcher);
      await resourceCache.getOrFetch('didDocument', 'c', fetcher);
      await resourceCache.getOrFetch('didDocument', 'a', fetcher);
      await resourceCache.getOrFetch('didDocument', 'b', fetcher);

      expect(fetcher).toHaveBeenCalledTimes(4);
      expect(resourceCache.stats().counters.didDocument).toEqual({ hit: 2, miss: 4, fill: 4, evict: 2, error: 0 });
    });

    it('should share one fetch between concurrent requests for the same resource', async function () {
      resourceCache.configure({ enabled: true });
      let resolveFetch: (value: unknown) => void;
      const fetcher = vi.fn(async () => await new Promise((resolve) => { resolveFetch = resolve; }));

      const pending = [
        resourceCache.getOrFetch('didDocument', 'did:example:123', fetcher),
        resourceCache.getOrFetch('didDocument', 'did:example:123', fetcher)
      ];
      resolveFetch({ id: 'did:example:123' });
      const results = await Promise.all(pending);

      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(results).toEqual([{ id: 'did:example:123' }, { id: 'did:example:123' }]);
      expect(resourceCache.stats().counters.didDocument).toEqual({ hit: 1, miss: 1, fill: 1, evict: 0, error: 0 });
    });

    it('should keep sharing an in-flight fetch even when the cache is full', async function () {
      resourceCache.configure({ enabled: true, maxEntries: 1 });
      const resolvers: Array<{ id: string, resolve: (value: unknown) => void }> = [];
      const fetcher = vi.fn(async (id: string) => await new Promise((resolve) => { resolvers.push({ id, resolve }); }));

      const firstA = resourceCache.getOrFetch('didDocument', 'did:example:a', async () => await fetcher('a'));
      const b = resourceCache.getOrFetch('didDocument', 'did:example:b', async () => await fetcher('b'));
      const secondA = resourceCache.getOrFetch('didDocument', 'did:example:a', async () => await fetcher('a'));
      for (const { id, resolve } of resolvers) {
        resolve({ id: `did:example:${id}` });
      }
      await Promise.all([firstA, b, secondA]);

      expect(fetcher.mock.calls.map(([id]) => id)).toEqual(['a', 'b']);
      expect(resourceCache.stats().size).toBe(1);
    });

    it('should return but not cache a fetch that finishes after the cache was turned off', async function () {
      resourceCache.configure({ enabled: true });
      let resolveFetch: (value: unknown) => void;
      const fetcher = vi.fn(async () => await new Promise((resolve) => { resolveFetch = resolve; }));

      const pending = resourceCache.getOrFetch('issuerProfile', 'https://issuer.example/profile.json', fetcher);
      resourceCache.configure({ enabled: false });
      resolveFetch({ id: 'profile' });

      expect(await pending).toEqual({ id: 'profile' });
      expect(resourceCache.stats().size).toBe(0);
      expect(resourceCache.stats().counters.issuerProfile.fill).toBe(0);
    });

    it('should not cache a failed fetch', async function () {
      resourceCache.configure({ enabled: true });
      const fetcher = vi.fn()
        .mockRejectedValueOnce(new Error('status code: 503'))
        .mockResolvedValueOnce({ id: 'profile' });

      await expect(resourceCache.getOrFetch('issuerProfile', 'https://issuer.example/profile.json', fetcher)).rejects.toThrow('status code: 503');
      const result = await resourceCache.getOrFetch('issuerProfile', 'https://issuer.example/profile.json', fetcher);

      expect(result).toEqual({ id: 'profile' });
      expect(fetcher).toHaveBeenCalledTimes(2);
      expect(resourceCache.stats().counters.issuerProfile).toEqual({ hit: 0, miss: 2, fill: 1, evict: 0, error: 1 });
    });

    it('should not cache an empty result', async function () {
      resourceCache.configure({ enabled: true });
      const fetcher = vi.fn(async () => undefined);

      await resourceCache.getOrFetch('didDocument', 'did:example:missing', fetcher);
      await resourceCache.getOrFetch('didDocument', 'did:example:missing', fetcher);

      expect(fetcher).toHaveBeenCalledTimes(2);
      expect(resourceCache.stats().size).toBe(0);
    });

    it('should keep the same key apart for different kinds of resource', async function () {
      resourceCache.configure({ enabled: true });
      const fetcher = vi.fn(async () => ({}));

      await resourceCache.getOrFetch('issuerProfile', 'https://example/resource', fetcher);
      await resourceCache.getOrFetch('credentialSchema', 'https://example/resource', fetcher);

      expect(fetcher).toHaveBeenCalledTimes(2);
    });
  });

  describe('given it is disabled after being used', function () {
    it('should drop the cached entries', async function () {
      resourceCache.configure({ enabled: true });
      await resourceCache.getOrFetch('issuerProfile', 'https://issuer.example/profile.json', async () => ({}));

      resourceCache.configure({ enabled: false });

      expect(resourceCache.stats().size).toBe(0);
    });
  });

  describe('given invalid settings', function () {
    it('should keep the previous values', function () {
      resourceCache.configure({ enabled: true, ttlSeconds: 120, maxEntries: 50 });

      resourceCache.configure({ ttlSeconds: -1, maxEntries: 0 });

      expect(resourceCache.stats()).toMatchObject({ enabled: true, ttlSeconds: 120, maxEntries: 50 });
    });
  });
  describe('clearResourceCache', function () {
    async function fill (kind: 'issuerProfile' | 'didDocument' | 'credentialSchema', key: string): Promise<void> {
      await resourceCache.getOrFetch(kind, key, async () => ({ key }));
    }

    it('should drop every cached entry by default', async function () {
      resourceCache.configure({ enabled: true });
      await fill('issuerProfile', 'https://issuer.example/profile.json');
      await fill('credentialSchema', 'https://schema.example/schema.json');

      clearResourceCache();

      expect(resourceCache.stats().size).toBe(0);
    });

    it('should drop only the entries of the given kind', async function () {
      resourceCache.configure({ enabled: true });
      await fill('issuerProfile', 'https://issuer.example/profile.json');
      await fill('credentialSchema', 'https://schema.example/schema.json');

      clearResourceCache({ kind: 'issuerProfile' });

      const fetcher = vi.fn(async () => ({ id: 'fresh' }));
      await resourceCache.getOrFetch('issuerProfile', 'https://issuer.example/profile.json', fetcher);
      await resourceCache.getOrFetch('credentialSchema', 'https://schema.example/schema.json', fetcher);
      expect(fetcher).toHaveBeenCalledTimes(1);
    });

    it('should drop only the given entry', async function () {
      resourceCache.configure({ enabled: true });
      await fill('issuerProfile', 'https://issuer.example/a.json');
      await fill('issuerProfile', 'https://issuer.example/b.json');

      clearResourceCache({ kind: 'issuerProfile', key: 'https://issuer.example/a.json' });

      const fetcher = vi.fn(async () => ({ id: 'fresh' }));
      await resourceCache.getOrFetch('issuerProfile', 'https://issuer.example/a.json', fetcher);
      await resourceCache.getOrFetch('issuerProfile', 'https://issuer.example/b.json', fetcher);
      expect(fetcher).toHaveBeenCalledTimes(1);
    });

    it('should drop a DID document for every resolver, given the DID', async function () {
      resourceCache.configure({ enabled: true });
      await fill('didDocument', 'https://resolver-1.example/1.0/identifiers/did:example:123');
      await fill('didDocument', 'https://resolver-2.example/did:example:123');
      await fill('didDocument', 'https://resolver-1.example/1.0/identifiers/did:example:456');

      clearResourceCache({ kind: 'didDocument', key: 'did:example:123' });

      expect(resourceCache.stats().size).toBe(1);
    });

    it('should not let a fetch that started before the clear put its result back', async function () {
      resourceCache.configure({ enabled: true });
      const resolvers: Array<(value: unknown) => void> = [];
      const fetcher = vi.fn(async () => await new Promise((resolve) => { resolvers.push(resolve); }));

      const stale = resourceCache.getOrFetch('issuerProfile', 'https://issuer.example/profile.json', fetcher);
      clearResourceCache();
      const fresh = resourceCache.getOrFetch('issuerProfile', 'https://issuer.example/profile.json', fetcher);
      resolvers[0]({ id: 'stale' });
      resolvers[1]({ id: 'fresh' });

      expect(await stale).toEqual({ id: 'stale' });
      expect(await fresh).toEqual({ id: 'fresh' });
      expect(fetcher).toHaveBeenCalledTimes(2);
      const cached = await resourceCache.getOrFetch('issuerProfile', 'https://issuer.example/profile.json', fetcher);
      expect(cached).toEqual({ id: 'fresh' });
    });
  });
});

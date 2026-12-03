import { describe, it, expect, afterAll, afterEach, beforeEach, vi } from 'vitest';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { checkBitStringStatusList } from '../../../src/inspectors';
import Certificate from '../../../src/certificate';
import { VERIFICATION_STATUSES } from '../../../src/constants/verificationStatuses';
import { ProblemDetailsType } from '../../../src/models/ProblemDetails';
import BlockcertsStatusList2021 from '../../fixtures/blockcerts-status-list-2021.json';
import BlockcertsStatusList2021Suspension from '../../fixtures/blockcerts-status-list-2021-suspension.json';
import BlockcertsBitstringStatusList from '../../fixtures/blockcerts-bitstring-status-list.json';
import StatusList2021Revoked from '../../fixtures/v3/cert-rl-status-list-2021-revoked.json';
import StatusList2021Suspended from '../../fixtures/v3/cert-rl-status-list-2021-suspended.json';
import StatusList2021 from '../../fixtures/v3/cert-rl-status-list-2021.json';
import { setRequestHandler } from '../../../src/helpers/request';

vi.mock('@blockcerts/explorer-lookup', async (importOriginal) => {
  const explorerLookup = await importOriginal();
  return {
    ...explorerLookup,
    request: async function ({ url, method, body }) {
      if (url.startsWith(cacheServiceUrl)) {
        return await handleCacheServiceRequest({ url, method, body });
      }

      if (url === 'https://www.blockcerts.org/samples/3.0/status-list-2021.json') {
        return JSON.stringify(BlockcertsStatusList2021);
      }

      if (url === 'https://www.blockcerts.org/samples/3.0/status-list-2021-suspension.json') {
        return JSON.stringify(BlockcertsStatusList2021Suspension);
      }

      if (url === 'https://www.blockcerts.org/samples/3.0/bitstring-status-list.json') {
        return JSON.stringify(BlockcertsBitstringStatusList);
      }

      if (url === tamperedListUrl) {
        return JSON.stringify({
          ...BlockcertsStatusList2021,
          credentialSubject: {
            encodedList: 'H4sIAAAAAAAAA-3BMQEAAADCoPVPbQwfoAAAAAAAAAAAAAAAAAAAAIC3AYbSVKsAQAAA'
          }
        });
      }

      if (url === withTtlListUrl) {
        withTtlListFetchCount++;
        return JSON.stringify(withTtlCredential);
      }

      if (url === undefinedListUrl) {
        return undefined;
      }

      if (url === notFoundListUrl) {
        return await Promise.reject(new Error('Error fetching url:' + url + '; status code:404'));
      }
    }
  };
});

const tamperedListUrl = 'https://www.blockcerts.org/samples/3.0/status-list-2021--tampered.json';
const undefinedListUrl = 'https://www.blockcerts.org/samples/3.0/status-list-2021--undefined.json';
const notFoundListUrl = 'https://www.blockcerts.org/samples/3.0/status-list-2021--not-found.json';
const withTtlListUrl = 'https://www.blockcerts.org/samples/3.0/status-list-2021--with-ttl.json';
const withTtlCredential = {
  ...BlockcertsStatusList2021,
  credentialSubject: {
    ...BlockcertsStatusList2021.credentialSubject,
    ttl: 60000 // 1 minute
  }
};

const cacheServiceUrl = 'https://cache.example.com/status-list-cache?token=secret-token';
const cacheServiceRequests: Array<{ url: string; method?: string; body?: any }> = [];
let cacheServiceStore = new Map<string, { credential: any; cachedAt: number }>();
let withTtlListFetchCount = 0;
let cacheServiceGetResponseOverride: string | undefined;

async function handleCacheServiceRequest ({ url, method, body }: { url: string; method?: string; body?: any }): Promise<string | undefined> {
  cacheServiceRequests.push({ url, method, body });

  if (!method || method === 'GET') {
    if (cacheServiceGetResponseOverride !== undefined) {
      return cacheServiceGetResponseOverride;
    }

    const targetUrl = new URL(url).searchParams.get('url');
    const cacheEntry = cacheServiceStore.get(targetUrl);
    return cacheEntry ? JSON.stringify(cacheEntry) : undefined;
  }

  if (method === 'POST') {
    const payload = JSON.parse(body);
    cacheServiceStore.set(payload.url, { credential: payload.credential, cachedAt: payload.cachedAt });
    return undefined;
  }

  return undefined;
}


describe('checkBitStringStatusList inspector test suite', function () {
  afterAll(function () {
    vi.restoreAllMocks();
  });

  beforeEach(function () {
    cacheServiceRequests.length = 0;
    cacheServiceStore = new Map();
    withTtlListFetchCount = 0;
    cacheServiceGetResponseOverride = undefined;
  });

  describe('when the certificate has been revoked', function () {
    it('should throw', async function () {
      await expect(async () => {
        await checkBitStringStatusList(StatusList2021Revoked.credentialStatus);
      }).rejects.toThrow('This certificate has been revoked by the issuer.');
    });

    it('should throw a VerifierError with problemDetails.type set to CREDENTIAL_REVOKED', async function () {
      const error = await checkBitStringStatusList(StatusList2021Revoked.credentialStatus).catch(e => e);
      expect(error.problemDetails.type).toBe(ProblemDetailsType.CREDENTIAL_REVOKED);
    });
  });

  describe('when the certificate has been suspended', function () {
    it('should throw', async function () {
      await expect(async () => {
        await checkBitStringStatusList(StatusList2021Suspended.credentialStatus);
      }).rejects.toThrow('This certificate has been suspended by the issuer.');
    });

    it('should throw a VerifierError with problemDetails.type set to CREDENTIAL_SUSPENDED', async function () {
      const error = await checkBitStringStatusList(StatusList2021Suspended.credentialStatus).catch(e => e);
      expect(error.problemDetails.type).toBe(ProblemDetailsType.CREDENTIAL_SUSPENDED);
    });
  });

  describe('when the certificate has not been revoked nor suspended', function () {
    it('should verify', async function () {
      let failed = false;

      try {
        await checkBitStringStatusList(StatusList2021.credentialStatus);
      } catch {
        failed = true;
      }

      expect(failed).toBe(false);
    });
  });

  describe('when the credentialStatus type is BitstringStatusListEntry', function () {
    const bitstringStatusListCredential = 'https://www.blockcerts.org/samples/3.0/bitstring-status-list.json';

    it('should throw when the entry at the given index is set (revoked)', async function () {
      const revokedEntry = {
        id: `${bitstringStatusListCredential}#23547`,
        type: 'BitstringStatusListEntry',
        statusPurpose: 'revocation',
        statusListIndex: '23547',
        statusListCredential: bitstringStatusListCredential
      };

      await expect(async () => {
        await checkBitStringStatusList(revokedEntry);
      }).rejects.toThrow('This certificate has been revoked by the issuer.');
    });

    it('should verify when the entry at the given index is not set', async function () {
      const activeEntry = {
        id: `${bitstringStatusListCredential}#501`,
        type: 'BitstringStatusListEntry',
        statusPurpose: 'revocation',
        statusListIndex: '501',
        statusListCredential: bitstringStatusListCredential
      };

      await expect(checkBitStringStatusList(activeEntry)).resolves.toBeUndefined();
    });
  });

  describe('when the revocation list has been tampered with', function () {
    it('should throw', async function () {
      const tamperedList = JSON.parse(JSON.stringify(StatusList2021Revoked));
      tamperedList.credentialStatus.statusListCredential = tamperedListUrl;

      await expect(async () => {
        await checkBitStringStatusList(tamperedList.credentialStatus);
      }).rejects.toThrow('The authenticity of the revocation list could not be verified.');
    });

    it('should throw a VerifierError with a different problemDetails.type, since this is an infrastructure failure and not an actual revoked/suspended outcome', async function () {
      const tamperedList = JSON.parse(JSON.stringify(StatusList2021Revoked));
      tamperedList.credentialStatus.statusListCredential = tamperedListUrl;

      const error = await checkBitStringStatusList(tamperedList.credentialStatus).catch(e => e);
      expect(error.problemDetails.type).toBe(ProblemDetailsType.STATUS_VERIFICATION_ERROR);
    });
  });

  describe('when no revocation list could be retrieved at the URL', function () {
    it('should throw', async function () {
      const undefinedList = JSON.parse(JSON.stringify(StatusList2021Revoked));
      undefinedList.credentialStatus.statusListCredential = undefinedListUrl;

      await expect(async () => {
        await checkBitStringStatusList(undefinedList.credentialStatus);
      }).rejects.toThrow(`No status list could be found at the specified URL for 'statusListCredential': ${undefinedListUrl}.`);
    });
  });

  describe('when the revocation list URL yields a 404 rejection', function () {
    it('should throw', async function () {
      const notFoundList = JSON.parse(JSON.stringify(StatusList2021Revoked));
      notFoundList.credentialStatus.statusListCredential = notFoundListUrl;

      await expect(async () => {
        await checkBitStringStatusList(notFoundList.credentialStatus);
      }).rejects.toThrow(`No status list could be found at the specified URL for 'statusListCredential': ${notFoundListUrl}.`);
    });
  });

  describe('when there are multiple non-revocation entries', function () {
    it('should report suspended when one of the suspension entries is active', async function () {
      const inactiveSuspensionEntry = {
        id: 'https://www.blockcerts.org/samples/3.0/status-list-2021-suspension.json#0',
        type: 'StatusList2021Entry',
        statusPurpose: 'suspension',
        statusListIndex: '0',
        statusListCredential: 'https://www.blockcerts.org/samples/3.0/status-list-2021-suspension.json'
      };
      const activeSuspensionEntry = {
        id: 'https://www.blockcerts.org/samples/3.0/status-list-2021-suspension.json#12354',
        type: 'StatusList2021Entry',
        statusPurpose: 'suspension',
        statusListIndex: '12354',
        statusListCredential: 'https://www.blockcerts.org/samples/3.0/status-list-2021-suspension.json'
      };

      await expect(async () => {
        await checkBitStringStatusList([inactiveSuspensionEntry, activeSuspensionEntry]);
      }).rejects.toThrow('This certificate has been suspended by the issuer.');
    });
  });

  describe('when the certificate is both revoked and suspended', function () {
    const revokedEntry = {
      id: 'https://www.blockcerts.org/samples/3.0/status-list-2021.json#23547',
      type: 'StatusList2021Entry',
      statusPurpose: 'revocation',
      statusListIndex: '23547',
      statusListCredential: 'https://www.blockcerts.org/samples/3.0/status-list-2021.json'
    };
    const suspendedEntry = {
      id: 'https://www.blockcerts.org/samples/3.0/status-list-2021-suspension.json#12354',
      type: 'StatusList2021Entry',
      statusPurpose: 'suspension',
      statusListIndex: '12354',
      statusListCredential: 'https://www.blockcerts.org/samples/3.0/status-list-2021-suspension.json'
    };

    it('should report revoked when the revocation entry comes first', async function () {
      await expect(async () => {
        await checkBitStringStatusList([revokedEntry, suspendedEntry]);
      }).rejects.toThrow('This certificate has been revoked by the issuer.');
    });

    it('should report revoked when the suspension entry comes first', async function () {
      await expect(async () => {
        await checkBitStringStatusList([suspendedEntry, revokedEntry]);
      }).rejects.toThrow('This certificate has been revoked by the issuer.');
    });
  });

  describe('when a statusListCredentialCacheUrl is provided', function () {
    let verifySpy: any;
    let initSpy: any;

    beforeEach(function () {
      // adding a `ttl` to a cloned fixture invalidates its original proof; authenticity verification
      // itself is already covered by the other test suites in this file, so it is stubbed here to
      // isolate the caching/ttl logic under test.
      initSpy = vi.spyOn(Certificate.prototype, 'init').mockResolvedValue(undefined);
      verifySpy = vi.spyOn(Certificate.prototype, 'verify').mockResolvedValue({
        status: VERIFICATION_STATUSES.SUCCESS
      } as any);
    });

    afterEach(function () {
      initSpy.mockRestore();
      verifySpy.mockRestore();
    });

    const noTtlEntry = {
      id: 'https://www.blockcerts.org/samples/3.0/status-list-2021.json#23546',
      type: 'StatusList2021Entry',
      statusPurpose: 'revocation',
      statusListIndex: '23546',
      statusListCredential: 'https://www.blockcerts.org/samples/3.0/status-list-2021.json'
    };

    const cacheableEntry = {
      id: `${withTtlListUrl}#23546`,
      type: 'StatusList2021Entry',
      statusPurpose: 'revocation',
      statusListIndex: '23546',
      statusListCredential: withTtlListUrl
    };

    describe('and the option is not set', function () {
      it('should never contact the caching service', async function () {
        await checkBitStringStatusList(cacheableEntry);
        expect(cacheServiceRequests.length).toBe(0);
      });
    });

    describe('and the status list credential has no ttl', function () {
      it('should not write to the cache', async function () {
        await checkBitStringStatusList(noTtlEntry, { statusListCredentialCacheUrl: cacheServiceUrl });

        const writeRequests = cacheServiceRequests.filter(r => r.method === 'POST');
        expect(writeRequests.length).toBe(0);
      });

      it('should preserve existing query params (e.g. an auth token) on the cache read request', async function () {
        await checkBitStringStatusList(noTtlEntry, { statusListCredentialCacheUrl: cacheServiceUrl });

        const readRequest = cacheServiceRequests.find(r => !r.method || r.method === 'GET');
        expect(new URL(readRequest.url).searchParams.get('token')).toBe('secret-token');
      });
    });

    describe('and the status list credential has a ttl', function () {
      it('should write a fresh fetch to the cache', async function () {
        await checkBitStringStatusList(cacheableEntry, { statusListCredentialCacheUrl: cacheServiceUrl });

        const writeRequests = cacheServiceRequests.filter(r => r.method === 'POST');
        expect(writeRequests.length).toBe(1);
        const payload = JSON.parse(writeRequests[0].body);
        expect(payload.url).toBe(withTtlListUrl);
        expect(payload.credential.credentialSubject.ttl).toBe(60000);
        expect(typeof payload.cachedAt).toBe('number');
      });

      it('should report each fetch to a request handler as a status list or status list cache request', async function () {
        const seen: string[] = [];
        setRequestHandler(async (parameters, context, next) => {
          seen.push(`${context.resource} ${parameters.method ?? 'GET'}`);
          return await next(parameters);
        });

        try {
          await checkBitStringStatusList(cacheableEntry, { statusListCredentialCacheUrl: cacheServiceUrl });
        } finally {
          setRequestHandler(undefined);
        }

        expect(seen).toEqual(['statusListCache GET', 'statusList GET', 'statusListCache POST']);
      });

      it('should serve subsequent calls within the ttl window from the cache without refetching', async function () {
        await checkBitStringStatusList(cacheableEntry, { statusListCredentialCacheUrl: cacheServiceUrl });
        withTtlListFetchCount = 0;
        cacheServiceRequests.length = 0;

        await checkBitStringStatusList(cacheableEntry, { statusListCredentialCacheUrl: cacheServiceUrl });

        expect(withTtlListFetchCount).toBe(0);
        expect(cacheServiceRequests.some(r => !r.method || r.method === 'GET')).toBe(true);
        expect(cacheServiceRequests.some(r => r.method === 'POST')).toBe(false);
      });

      it('should refetch and re-cache once the cached entry has expired', async function () {
        await checkBitStringStatusList(cacheableEntry, { statusListCredentialCacheUrl: cacheServiceUrl });

        // simulate the cached entry having expired
        const cacheEntry = cacheServiceStore.get(withTtlListUrl);
        cacheEntry.cachedAt = Date.now() - 120000; // 2 minutes ago, ttl is 60s
        cacheServiceStore.set(withTtlListUrl, cacheEntry);

        withTtlListFetchCount = 0;

        await checkBitStringStatusList(cacheableEntry, { statusListCredentialCacheUrl: cacheServiceUrl });

        expect(withTtlListFetchCount).toBe(1);
      });
    });

    describe('and the caching service returns a response that does not match the expected contract', function () {
      const redactedCacheServiceUrl = 'https://cache.example.com/status-list-cache';

      it('should not throw when the caching service reports no cache entry (empty response)', async function () {
        cacheServiceGetResponseOverride = undefined;

        await expect(
          checkBitStringStatusList(cacheableEntry, { statusListCredentialCacheUrl: cacheServiceUrl })
        ).resolves.toBeUndefined();
      });

      it('should throw when the caching service response is not valid JSON', async function () {
        cacheServiceGetResponseOverride = 'not-json';

        await expect(async () => {
          await checkBitStringStatusList(cacheableEntry, { statusListCredentialCacheUrl: cacheServiceUrl });
        }).rejects.toThrow(`The status list cache service response does not match the expected format for URL: ${redactedCacheServiceUrl}.`);
      });

      it('should not leak the auth token query param embedded in statusListCredentialCacheUrl into the thrown error message', async function () {
        cacheServiceGetResponseOverride = 'not-json';

        await expect(async () => {
          await checkBitStringStatusList(cacheableEntry, { statusListCredentialCacheUrl: cacheServiceUrl });
        }).rejects.not.toThrow('secret-token');
      });

      it('should throw when the caching service response is missing the credential property', async function () {
        cacheServiceGetResponseOverride = JSON.stringify({ cachedAt: Date.now() });

        await expect(async () => {
          await checkBitStringStatusList(cacheableEntry, { statusListCredentialCacheUrl: cacheServiceUrl });
        }).rejects.toThrow(`The status list cache service response does not match the expected format for URL: ${redactedCacheServiceUrl}.`);
      });

      it('should throw when the caching service response has a non-numeric cachedAt property', async function () {
        cacheServiceGetResponseOverride = JSON.stringify({ credential: withTtlCredential, cachedAt: 'yesterday' });

        await expect(async () => {
          await checkBitStringStatusList(cacheableEntry, { statusListCredentialCacheUrl: cacheServiceUrl });
        }).rejects.toThrow(`The status list cache service response does not match the expected format for URL: ${redactedCacheServiceUrl}.`);
      });
    });
  });

  describe('when a statusListCredentialCacheUrl is provided as a filesystem path', function () {
    let verifySpy: any;
    let initSpy: any;
    let cacheDir: string;
    let cacheFilePath: string;

    const noTtlEntry = {
      id: 'https://www.blockcerts.org/samples/3.0/status-list-2021.json#23546',
      type: 'StatusList2021Entry',
      statusPurpose: 'revocation',
      statusListIndex: '23546',
      statusListCredential: 'https://www.blockcerts.org/samples/3.0/status-list-2021.json'
    };

    const cacheableEntry = {
      id: `${withTtlListUrl}#23546`,
      type: 'StatusList2021Entry',
      statusPurpose: 'revocation',
      statusListIndex: '23546',
      statusListCredential: withTtlListUrl
    };

    beforeEach(async function () {
      initSpy = vi.spyOn(Certificate.prototype, 'init').mockResolvedValue(undefined);
      verifySpy = vi.spyOn(Certificate.prototype, 'verify').mockResolvedValue({
        status: VERIFICATION_STATUSES.SUCCESS
      } as any);

      cacheDir = await mkdtemp(join(tmpdir(), 'cert-verifier-js-status-list-cache-'));
      cacheFilePath = join(cacheDir, 'status-list-cache.json');
      withTtlListFetchCount = 0;
    });

    afterEach(async function () {
      initSpy.mockRestore();
      verifySpy.mockRestore();
      await rm(cacheDir, { recursive: true, force: true });
    });

    describe('and the option is not set', function () {
      it('should never write a cache file', async function () {
        await checkBitStringStatusList(cacheableEntry);

        await expect(readFile(cacheFilePath, 'utf-8')).rejects.toThrow();
      });
    });

    describe('and the status list credential has no ttl', function () {
      it('should not write to the cache', async function () {
        await checkBitStringStatusList(noTtlEntry, { statusListCredentialCacheUrl: cacheFilePath });

        await expect(readFile(cacheFilePath, 'utf-8')).rejects.toThrow();
      });
    });

    describe('and the status list credential has a ttl', function () {
      it('should write a fresh fetch to the cache file, keyed by url, shaped as { cachedAt, credential }', async function () {
        await checkBitStringStatusList(cacheableEntry, { statusListCredentialCacheUrl: cacheFilePath });

        const store = JSON.parse(await readFile(cacheFilePath, 'utf-8'));
        expect(Object.keys(store)).toEqual([withTtlListUrl]);
        expect(store[withTtlListUrl].credential.credentialSubject.ttl).toBe(60000);
        expect(typeof store[withTtlListUrl].cachedAt).toBe('number');
      });

      it('should create intermediate directories for the cache file path if missing', async function () {
        const nestedCacheFilePath = join(cacheDir, 'nested', 'dir', 'status-list-cache.json');

        await checkBitStringStatusList(cacheableEntry, { statusListCredentialCacheUrl: nestedCacheFilePath });

        const store = JSON.parse(await readFile(nestedCacheFilePath, 'utf-8'));
        expect(store[withTtlListUrl].credential.credentialSubject.ttl).toBe(60000);
      });

      it('should serve subsequent calls within the ttl window from the cache without refetching', async function () {
        await checkBitStringStatusList(cacheableEntry, { statusListCredentialCacheUrl: cacheFilePath });
        withTtlListFetchCount = 0;

        await checkBitStringStatusList(cacheableEntry, { statusListCredentialCacheUrl: cacheFilePath });

        expect(withTtlListFetchCount).toBe(0);
      });

      it('should refetch and re-cache once the cached entry has expired', async function () {
        await checkBitStringStatusList(cacheableEntry, { statusListCredentialCacheUrl: cacheFilePath });

        const store = JSON.parse(await readFile(cacheFilePath, 'utf-8'));
        store[withTtlListUrl].cachedAt = Date.now() - 120000; // 2 minutes ago, ttl is 60s
        await writeFile(cacheFilePath, JSON.stringify(store), 'utf-8');

        withTtlListFetchCount = 0;

        await checkBitStringStatusList(cacheableEntry, { statusListCredentialCacheUrl: cacheFilePath });

        expect(withTtlListFetchCount).toBe(1);
      });
    });

    describe('and the cache file does not match the expected contract', function () {
      it('should not throw when no cache file has been written yet', async function () {
        await expect(
          checkBitStringStatusList(cacheableEntry, { statusListCredentialCacheUrl: cacheFilePath })
        ).resolves.toBeUndefined();
      });

      it('should throw when the cache file does not contain valid JSON', async function () {
        await mkdir(cacheDir, { recursive: true });
        await writeFile(cacheFilePath, 'not-json', 'utf-8');

        await expect(async () => {
          await checkBitStringStatusList(cacheableEntry, { statusListCredentialCacheUrl: cacheFilePath });
        }).rejects.toThrow(`The status list cache service response does not match the expected format for URL: ${cacheFilePath}.`);
      });

      it('should throw when the cache entry for the url is missing the credential property', async function () {
        await writeFile(cacheFilePath, JSON.stringify({ [withTtlListUrl]: { cachedAt: Date.now() } }), 'utf-8');

        await expect(async () => {
          await checkBitStringStatusList(cacheableEntry, { statusListCredentialCacheUrl: cacheFilePath });
        }).rejects.toThrow(`The status list cache service response does not match the expected format for URL: ${cacheFilePath}.`);
      });

      it('should throw when the cache entry for the url has a non-numeric cachedAt property', async function () {
        await writeFile(cacheFilePath, JSON.stringify({ [withTtlListUrl]: { credential: withTtlCredential, cachedAt: 'yesterday' } }), 'utf-8');

        await expect(async () => {
          await checkBitStringStatusList(cacheableEntry, { statusListCredentialCacheUrl: cacheFilePath });
        }).rejects.toThrow(`The status list cache service response does not match the expected format for URL: ${cacheFilePath}.`);
      });
    });

    describe('and the library is running outside a Node environment (e.g. a browser)', function () {
      let originalNodeVersion: string | undefined;

      beforeEach(function () {
        originalNodeVersion = process.versions.node;
        // simulate a non-Node runtime (e.g. a browser bundle) where process.versions.node is undefined
        // @ts-expect-error simulating a non-Node environment for this test only
        delete process.versions.node;
      });

      afterEach(function () {
        process.versions.node = originalNodeVersion as string;
      });

      it('should throw a clear VerifierError instead of attempting the fs/promises import', async function () {
        await expect(async () => {
          await checkBitStringStatusList(cacheableEntry, { statusListCredentialCacheUrl: cacheFilePath });
        }).rejects.toThrow(`Filesystem caching via statusListCredentialCacheUrl is only supported in a Node/server-side environment, not in a browser. Received path: ${cacheFilePath}.`);
      });

      it('should not have written anything to the filesystem', async function () {
        await expect(async () => {
          await checkBitStringStatusList(cacheableEntry, { statusListCredentialCacheUrl: cacheFilePath });
        }).rejects.toThrow();

        await expect(readFile(cacheFilePath, 'utf-8')).rejects.toThrow();
      });
    });
    describe('and the cache file contains other expired entries', function () {
      it('should prune expired entries from the cache file on startup, keeping fresh and ttl-less entries', async function () {
        const otherExpiredUrl = 'https://www.blockcerts.org/samples/3.0/other-status-list.json';
        const otherFreshUrl = 'https://www.blockcerts.org/samples/3.0/fresh-status-list.json';
        const otherNoTtlUrl = 'https://www.blockcerts.org/samples/3.0/no-ttl-status-list.json';

        await mkdir(cacheDir, { recursive: true });
        await writeFile(cacheFilePath, JSON.stringify({
          [otherExpiredUrl]: {
            credential: { credentialSubject: { ttl: 60000 } },
            cachedAt: Date.now() - 120000 // 2 minutes ago, ttl is 60s -> expired
          },
          [otherFreshUrl]: {
            credential: { credentialSubject: { ttl: 60000 } },
            cachedAt: Date.now() // fresh
          },
          [otherNoTtlUrl]: {
            credential: { credentialSubject: {} }, // no ttl -> no basis to expire, kept untouched
            cachedAt: Date.now() - 999999999
          }
        }), 'utf-8');

        await checkBitStringStatusList(noTtlEntry, { statusListCredentialCacheUrl: cacheFilePath });

        const store = JSON.parse(await readFile(cacheFilePath, 'utf-8'));
        expect(Object.keys(store).sort()).toEqual([otherFreshUrl, otherNoTtlUrl].sort());
      });

      it('should not rewrite the cache file when there is nothing to prune', async function () {
        const otherFreshUrl = 'https://www.blockcerts.org/samples/3.0/fresh-status-list.json';

        await mkdir(cacheDir, { recursive: true });
        await writeFile(cacheFilePath, JSON.stringify({
          [otherFreshUrl]: {
            credential: { credentialSubject: { ttl: 60000 } },
            cachedAt: Date.now()
          }
        }), 'utf-8');

        const before = await readFile(cacheFilePath, 'utf-8');

        await checkBitStringStatusList(noTtlEntry, { statusListCredentialCacheUrl: cacheFilePath });

        const after = await readFile(cacheFilePath, 'utf-8');
        expect(after).toBe(before);
      });

      it('should not prune the http caching service, only the filesystem cache is garbage collected by this library', async function () {
        cacheServiceStore.set(withTtlListUrl, {
          credential: withTtlCredential,
          cachedAt: Date.now() - 120000 // expired, ttl is 60s
        });

        await checkBitStringStatusList(cacheableEntry, { statusListCredentialCacheUrl: cacheServiceUrl });

        // the expired entry is still present in the http store; the library does not delete it,
        // it simply treats it as stale and refetches/overwrites it on the next read/write cycle
        expect(cacheServiceStore.has(withTtlListUrl)).toBe(true);
      });
    });
  });
});

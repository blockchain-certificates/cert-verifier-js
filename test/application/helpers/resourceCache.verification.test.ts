import { describe, it, expect, vi, afterEach } from 'vitest';
import { configureResourceCache, getResourceCacheStats } from '../../../src';
import resourceCache from '../../../src/helpers/resourceCache';
import getIssuerProfile from '../../../src/domain/verifier/useCases/getIssuerProfile';
import resolve from '../../../src/domain/did/useCases/resolve';
import checkCredentialSchemaConformity from '../../../src/inspectors/checkCredentialSchemaConformity';
import issuerProfileV2JsonFixture from '../domain/verifier/useCases/fixtures/issuerProfileV2JsonFixture';

const request = vi.hoisted(() => vi.fn());

vi.mock('@blockcerts/explorer-lookup', async (importOriginal) => {
  const explorerLookup: any = await importOriginal();
  return { ...explorerLookup, request };
});

describe('resource cache in verification', function () {
  afterEach(function () {
    resourceCache.reset();
    request.mockReset();
  });

  describe('given the cache is enabled', function () {
    it('should fetch an issuer profile once', async function () {
      configureResourceCache({ enabled: true });
      request.mockResolvedValue(JSON.stringify(issuerProfileV2JsonFixture));

      await getIssuerProfile('https://issuer.example.org/profile.json');
      await getIssuerProfile('https://issuer.example.org/profile.json');

      expect(request).toHaveBeenCalledTimes(1);
      expect(getResourceCacheStats().counters.issuerProfile).toMatchObject({ hit: 1, miss: 1, fill: 1 });
    });

    it('should not cache an invalid issuer profile', async function () {
      configureResourceCache({ enabled: true });
      request.mockResolvedValue(JSON.stringify({ type: 'NotAProfile' }));

      await expect(getIssuerProfile('https://issuer.example.org/profile.json')).rejects.toThrow();
      await expect(getIssuerProfile('https://issuer.example.org/profile.json')).rejects.toThrow();

      expect(request).toHaveBeenCalledTimes(2);
    });

    it('should resolve a DID once per resolver', async function () {
      configureResourceCache({ enabled: true });
      request.mockResolvedValue(JSON.stringify({ didDocument: { id: 'did:example:123' } }));

      await resolve('did:example:123', 'https://resolver-a.example.org/1.0/identifiers');
      await resolve('did:example:123', 'https://resolver-a.example.org/1.0/identifiers');
      await resolve('did:example:123', 'https://resolver-b.example.org/1.0/identifiers');

      expect(request).toHaveBeenCalledTimes(2);
    });

    it('should fetch a credential schema once', async function () {
      configureResourceCache({ enabled: true });
      request.mockResolvedValue(JSON.stringify({ type: 'object' }));
      const schema = { id: 'https://schema.example.org/schema.json', type: 'JsonSchema' };

      await checkCredentialSchemaConformity({ name: 'subject' }, schema);
      await checkCredentialSchemaConformity({ name: 'subject' }, schema);

      expect(request).toHaveBeenCalledTimes(1);
    });

    it('should not cache a credential schema that could not be parsed', async function () {
      configureResourceCache({ enabled: true });
      request.mockResolvedValueOnce('').mockResolvedValueOnce(JSON.stringify({ type: 'object' }));
      const schema = { id: 'https://schema.example.org/schema.json', type: 'JsonSchema' };

      await expect(checkCredentialSchemaConformity({ name: 'subject' }, schema)).rejects.toThrow('could not be parsed');
      await checkCredentialSchemaConformity({ name: 'subject' }, schema);

      expect(request).toHaveBeenCalledTimes(2);
      expect(getResourceCacheStats().counters.credentialSchema).toMatchObject({ error: 1, fill: 1 });
    });
  });

  describe('given the cache is not enabled', function () {
    it('should fetch an issuer profile every time', async function () {
      request.mockResolvedValue(JSON.stringify(issuerProfileV2JsonFixture));

      await getIssuerProfile('https://issuer.example.org/profile.json');
      await getIssuerProfile('https://issuer.example.org/profile.json');

      expect(request).toHaveBeenCalledTimes(2);
    });
  });
});

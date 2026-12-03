import { describe, it, expect, vi, afterEach } from 'vitest';
import request, { setRequestHandler } from '../../../src/helpers/request';
import getIssuerProfile from '../../../src/domain/verifier/useCases/getIssuerProfile';
import getRevokedAssertions from '../../../src/domain/verifier/useCases/getRevokedAssertions';
import resolve from '../../../src/domain/did/useCases/resolve';
import checkCredentialSchemaConformity from '../../../src/inspectors/checkCredentialSchemaConformity';
import issuerProfileV2JsonFixture from '../domain/verifier/useCases/fixtures/issuerProfileV2JsonFixture';

const defaultRequest = vi.hoisted(() => vi.fn());

vi.mock('@blockcerts/explorer-lookup', async (importOriginal) => {
  const explorerLookup: any = await importOriginal();
  return { ...explorerLookup, request: defaultRequest };
});

describe('request helper', function () {
  afterEach(function () {
    setRequestHandler(undefined);
    defaultRequest.mockReset();
  });

  describe('given no request handler is set', function () {
    it('should use the default request', async function () {
      defaultRequest.mockResolvedValue('response');

      const result = await request({ url: 'https://example.org/resource.json' }, { resource: 'issuerProfile' });

      expect(result).toBe('response');
      expect(defaultRequest).toHaveBeenCalledWith({ url: 'https://example.org/resource.json' });
    });
  });

  describe('given a request handler is set', function () {
    it('should call the handler with the parameters, the context and the default request', async function () {
      const handler = vi.fn(async () => 'handled');
      setRequestHandler(handler);

      const result = await request({ url: 'https://example.org/resource.json' }, { resource: 'credentialSchema' });

      expect(result).toBe('handled');
      expect(defaultRequest).not.toHaveBeenCalled();
      expect(handler).toHaveBeenCalledWith({ url: 'https://example.org/resource.json' }, { resource: 'credentialSchema' }, expect.any(Function));
    });

    it('should let the handler delegate to the default request', async function () {
      defaultRequest.mockResolvedValue('from default');
      setRequestHandler(async (parameters, context, next) => await next(parameters));

      const result = await request({ url: 'https://example.org/resource.json', forceHttp: true }, { resource: 'didDocument' });

      expect(result).toBe('from default');
      expect(defaultRequest).toHaveBeenCalledWith({ url: 'https://example.org/resource.json', forceHttp: true });
    });
  });

  describe('given the handler is unset', function () {
    it('should use the default request again', async function () {
      defaultRequest.mockResolvedValue('response');
      setRequestHandler(async () => 'handled');

      setRequestHandler(undefined);

      expect(await request({ url: 'https://example.org/resource.json' }, { resource: 'issuerProfile' })).toBe('response');
    });
  });

  describe('fetches made during verification', function () {
    const seen: Array<{ url: string; resource: string }> = [];

    afterEach(function () {
      seen.length = 0;
    });

    function recordWith (response: string): void {
      setRequestHandler(async (parameters, context) => {
        seen.push({ url: parameters.url, resource: context.resource });
        return response;
      });
    }

    it('should report an issuer profile fetch', async function () {
      recordWith(JSON.stringify(issuerProfileV2JsonFixture));

      await getIssuerProfile('https://issuer.example.org/profile.json');

      expect(seen).toEqual([{ url: 'https://issuer.example.org/profile.json', resource: 'issuerProfile' }]);
    });

    it('should report a DID resolution', async function () {
      recordWith(JSON.stringify({ didDocument: { id: 'did:example:123' } }));

      await resolve('did:example:123', 'https://resolver.example.org/1.0/identifiers');

      expect(seen).toEqual([{ url: 'https://resolver.example.org/1.0/identifiers/did:example:123', resource: 'didDocument' }]);
    });

    it('should report a revocation list fetch', async function () {
      recordWith(JSON.stringify({ revokedAssertions: [] }));

      await getRevokedAssertions('https://issuer.example.org/revocation-list.json');

      expect(seen).toEqual([{ url: 'https://issuer.example.org/revocation-list.json', resource: 'revocationList' }]);
    });

    it('should report a credential schema fetch', async function () {
      recordWith(JSON.stringify({ type: 'object' }));

      await checkCredentialSchemaConformity({ name: 'subject' }, { id: 'https://schema.example.org/schema.json', type: 'JsonSchema' });

      expect(seen).toEqual([{ url: 'https://schema.example.org/schema.json', resource: 'credentialSchema' }]);
    });
  });
});

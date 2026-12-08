import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { sha256 } from '@noble/hashes/sha2.js';
import Verifier from '../../../src/verifier';
import { SUB_STEPS } from '../../../src/domain/verifier/entities/verificationSteps';
import { VERIFICATION_STATUSES } from '../../../src';

const resourceContent = new TextEncoder().encode('related resource content');
const validDigestSRI = `sha256-${btoa(String.fromCharCode(...sha256(resourceContent)))}`;

function getVerifier (relatedResource?: any, context = ['https://www.w3.org/ns/credentials/v2']): any {
  const verifier: any = new Verifier({
    certificateJson: { '@context': context, type: ['VerifiableCredential'], relatedResource } as any,
    expires: '',
    id: 'urn:uuid:1',
    issuer: {} as any,
    revocationKey: null,
    explorerAPIs: []
  });
  verifier._stepsStatuses = [];
  verifier.issuer = {};
  verifier.proofVerifiers = [];
  verifier.registerSignatureVerificationSteps = () => {};
  verifier.registerIdentityVerificationSteps = () => {};
  verifier.prepareVerificationProcess();
  return verifier;
}

describe('Verifier checkRelatedResourcesIntegrity method test suite', function () {
  beforeEach(function () {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      arrayBuffer: async () => resourceContent.buffer.slice(resourceContent.byteOffset, resourceContent.byteOffset + resourceContent.byteLength)
    })));
  });

  afterEach(function () {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe('hasRelatedResourceDigests method', function () {
    it('is false when there is no relatedResource', function () {
      expect(getVerifier().hasRelatedResourceDigests()).toBe(false);
    });

    it('is false when no related resource carries a digest', function () {
      expect(getVerifier([{ id: 'https://example.com/a' }]).hasRelatedResourceDigests()).toBe(false);
    });

    it('is false when the credential is not VC v2', function () {
      const verifier = getVerifier({ id: 'https://example.com/a', digestSRI: validDigestSRI }, ['https://www.w3.org/2018/credentials/v1']);
      expect(verifier.hasRelatedResourceDigests()).toBe(false);
    });

    it('is true for a single object or an array with a digest', function () {
      expect(getVerifier({ id: 'https://example.com/a', digestSRI: '' }).hasRelatedResourceDigests()).toBe(true);
      expect(getVerifier({ id: 'https://example.com/a', digestMultibase: [] }).hasRelatedResourceDigests()).toBe(true);
      expect(getVerifier({ id: 'https://example.com/a', digestSRI: validDigestSRI }).hasRelatedResourceDigests()).toBe(true);
      expect(getVerifier([{ id: 'https://example.com/a', digestMultibase: 'uEiA' }]).hasRelatedResourceDigests()).toBe(true);
    });
  });

  describe('checkRelatedResourcesIntegrity step', function () {
    it('records a success when the digest matches', async function () {
      const verifier = getVerifier({ id: 'https://example.com/a', digestSRI: validDigestSRI });
      await verifier.checkRelatedResourcesIntegrity();

      expect(verifier._stepsStatuses).toEqual([
        { code: SUB_STEPS.checkRelatedResourcesIntegrity, status: VERIFICATION_STATUSES.SUCCESS }
      ]);
    });

    it('records a failure when the digest does not match', async function () {
      const verifier = getVerifier({ id: 'https://example.com/a', digestSRI: `sha256-${btoa(String.fromCharCode(...sha256(new Uint8Array([1]))))}` });
      await verifier.checkRelatedResourcesIntegrity();

      expect(verifier._stepsStatuses).toHaveLength(1);
      expect(verifier._stepsStatuses[0].code).toBe(SUB_STEPS.checkRelatedResourcesIntegrity);
      expect(verifier._stepsStatuses[0].status).toBe(VERIFICATION_STATUSES.FAILURE);
      expect(verifier._stepsStatuses[0].message).toContain('https://example.com/a');
    });

    it('is part of the verification process when a digest is present', async function () {
      const verifier = getVerifier({ id: 'https://example.com/a', digestSRI: validDigestSRI });

      expect(verifier.verificationProcess).toContain(SUB_STEPS.checkRelatedResourcesIntegrity);
    });

    it('is not part of the verification process without a digest', async function () {
      expect(getVerifier().verificationProcess).not.toContain(SUB_STEPS.checkRelatedResourcesIntegrity);
    });
  });
});

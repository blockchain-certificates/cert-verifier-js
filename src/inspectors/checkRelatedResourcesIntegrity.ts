import { sha256, sha384, sha512 } from '@noble/hashes/sha2.js';
import { VerifierError } from '../models';
import { ProblemDetailsType } from '../models/ProblemDetails';
import { SUB_STEPS } from '../domain/verifier/entities/verificationSteps';
import { getText } from '../domain/i18n/useCases';
import type { VCRelatedResource } from '../models/BlockcertsV3';

type HashFunction = (data: Uint8Array) => Uint8Array;

// digestSRI is restricted by the VC Data Model to these algorithms
// https://www.w3.org/TR/vc-data-model-2.0/#integrity-of-related-resources
const SRI_ALGORITHMS: Record<string, HashFunction> = { sha256, sha384, sha512 };
const SRI_STRENGTH = ['sha256', 'sha384', 'sha512'];

// multihash function codes https://github.com/multiformats/multicodec
const MULTIHASH_ALGORITHMS: Record<number, HashFunction> = {
  0x12: sha256,
  0x20: sha384,
  0x13: sha512
};

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

function fail (resourceId: string, reason: string): never {
  throw new VerifierError(
    SUB_STEPS.checkRelatedResourcesIntegrity,
    `${getText('errors', 'checkRelatedResourcesIntegrity')} ${resourceId} (${reason})`,
    ProblemDetailsType.CRYPTOGRAPHIC_SECURITY_ERROR
  );
}

function base64ToBytes (value: string): Uint8Array {
  const standard = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = standard.padEnd(Math.ceil(standard.length / 4) * 4, '=');
  const binary = atob(padded);
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

function base58ToBytes (value: string): Uint8Array {
  const bytes: number[] = [];
  for (const char of value) {
    let carry = BASE58_ALPHABET.indexOf(char);
    if (carry < 0) {
      throw new Error('invalid base58 character');
    }
    for (let i = 0; i < bytes.length; i++) {
      carry += bytes[i] * 58;
      bytes[i] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  for (const char of value) {
    if (char !== '1') {
      break;
    }
    bytes.push(0);
  }
  return Uint8Array.from(bytes.reverse());
}

function areEqual (a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, index) => byte === b[index]);
}

function verifyDigestSRI (resourceId: string, digestSRI: string, content: Uint8Array): void {
  const entries = digestSRI.trim().split(/\s+/)
    .map(token => {
      const [algorithm, ...rest] = token.split('-');
      // strip optional SRI options (after "?")
      return { algorithm: algorithm.toLowerCase(), value: rest.join('-').split('?')[0] };
    });

  const unsupported = entries.find(entry => !SRI_ALGORITHMS[entry.algorithm] || !entry.value);
  if (unsupported) {
    fail(resourceId, `unsupported or malformed digestSRI "${digestSRI}"`);
  }

  // per SRI, only the strongest algorithm provided is considered
  const strongest = SRI_STRENGTH[Math.max(...entries.map(entry => SRI_STRENGTH.indexOf(entry.algorithm)))];
  const computed = SRI_ALGORITHMS[strongest](content);
  const matches = entries
    .filter(entry => entry.algorithm === strongest)
    .some(entry => {
      try {
        return areEqual(base64ToBytes(entry.value), computed);
      } catch {
        return false;
      }
    });

  if (!matches) {
    fail(resourceId, 'digestSRI mismatch');
  }
}

function verifyDigestMultibase (resourceId: string, digestMultibase: string, content: Uint8Array): void {
  let multihash: Uint8Array;
  try {
    if (digestMultibase.startsWith('u')) {
      multihash = base64ToBytes(digestMultibase.slice(1));
    } else if (digestMultibase.startsWith('z')) {
      multihash = base58ToBytes(digestMultibase.slice(1));
    } else {
      throw new Error('unsupported multibase encoding');
    }
  } catch {
    return fail(resourceId, `unsupported or malformed digestMultibase "${digestMultibase}"`);
  }

  const hash = MULTIHASH_ALGORITHMS[multihash[0]];
  if (!hash || multihash.length < 2 || multihash[1] !== multihash.length - 2) {
    fail(resourceId, `unsupported or malformed multihash in digestMultibase "${digestMultibase}"`);
  }

  if (!areEqual(multihash.slice(2), hash(content))) {
    fail(resourceId, 'digestMultibase mismatch');
  }
}

async function fetchResource (resourceId: string): Promise<Uint8Array> {
  if (typeof resourceId !== 'string' || !/^https?:\/\//i.test(resourceId)) {
    fail(resourceId, 'resource is not retrievable over http(s)');
  }
  try {
    const response = await fetch(resourceId);
    if (!response.ok) {
      throw new Error(`status ${response.status}`);
    }
    return new Uint8Array(await response.arrayBuffer());
  } catch (error) {
    console.error(error);
    return fail(resourceId, 'resource could not be retrieved');
  }
}

// a digest property that is explicitly supplied, even if empty, must be verified rather than ignored
function hasDigest (resource: VCRelatedResource): boolean {
  return resource?.digestSRI != null || resource?.digestMultibase != null;
}

function getDigestList (resourceId: string, property: string, value: unknown): string[] {
  const digests = Array.isArray(value) ? value : [value];
  if (digests.length === 0 || digests.some(digest => typeof digest !== 'string' || digest.trim() === '')) {
    fail(resourceId, `${property} is empty or malformed`);
  }
  return digests as string[];
}

export default async function checkRelatedResourcesIntegrity (relatedResource: VCRelatedResource | VCRelatedResource[]): Promise<void> {
  const resources = Array.isArray(relatedResource) ? relatedResource : [relatedResource];

  for (const resource of resources) {
    if (!hasDigest(resource)) {
      continue;
    }

    const sriDigests = resource.digestSRI != null ? getDigestList(resource.id, 'digestSRI', resource.digestSRI) : [];
    const multibaseDigests = resource.digestMultibase != null
      ? getDigestList(resource.id, 'digestMultibase', resource.digestMultibase)
      : [];

    const content = await fetchResource(resource.id);

    sriDigests.forEach(digest => { verifyDigestSRI(resource.id, digest, content); });
    multibaseDigests.forEach(digest => { verifyDigestMultibase(resource.id, digest, content); });
  }
}

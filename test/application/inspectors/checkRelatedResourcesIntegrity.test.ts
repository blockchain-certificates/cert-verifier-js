import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { sha256, sha384, sha512 } from '@noble/hashes/sha2.js';
import checkRelatedResourcesIntegrity from '../../../src/inspectors/checkRelatedResourcesIntegrity';

const content = new TextEncoder().encode('related resource content');
const url = 'https://example.com/resource.txt';

function toBase64 (bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes));
}

function toBase64Url (bytes: Uint8Array): string {
  return toBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function multihash (code: number, digest: Uint8Array): Uint8Array {
  return Uint8Array.from([code, digest.length, ...digest]);
}

const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function toBase58 (bytes: Uint8Array): string {
  const digits: number[] = [];
  for (const byte of bytes) {
    let carry = byte;
    for (let i = 0; i < digits.length; i++) {
      carry += digits[i] << 8;
      digits[i] = carry % 58;
      carry = Math.floor(carry / 58);
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = Math.floor(carry / 58);
    }
  }
  return digits.reverse().map(d => BASE58[d]).join('');
}

describe('checkRelatedResourcesIntegrity test suite', function () {
  beforeEach(function () {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      arrayBuffer: async () => content.buffer.slice(content.byteOffset, content.byteOffset + content.byteLength)
    })));
  });

  afterEach(function () {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe('digestSRI', function () {
    it.each([
      ['sha256', sha256],
      ['sha384', sha384],
      ['sha512', sha512]
    ])('accepts a matching %s digest', async function (algorithm, hash) {
      await expect(checkRelatedResourcesIntegrity({ id: url, digestSRI: `${algorithm}-${toBase64(hash(content))}` }))
        .resolves.toBeUndefined();
    });

    it('rejects a mismatching digest', async function () {
      await expect(checkRelatedResourcesIntegrity({ id: url, digestSRI: `sha256-${toBase64(sha256(new Uint8Array([1])))}` }))
        .rejects.toThrow(/digestSRI mismatch/);
    });

    it('rejects an undecodable digest as a mismatch', async function () {
      await expect(checkRelatedResourcesIntegrity({ id: url, digestSRI: 'sha256-%%%' }))
        .rejects.toThrow(/digestSRI mismatch/);
    });

    it('rejects an unsupported algorithm', async function () {
      await expect(checkRelatedResourcesIntegrity({ id: url, digestSRI: 'md5-abcd' }))
        .rejects.toThrow(/unsupported or malformed digestSRI/);
    });
  });

  describe('digestMultibase', function () {
    it('accepts a matching base64url (u) sha-256 digest', async function () {
      const digestMultibase = `u${toBase64Url(multihash(0x12, sha256(content)))}`;
      await expect(checkRelatedResourcesIntegrity({ id: url, digestMultibase })).resolves.toBeUndefined();
    });

    it('accepts a matching base58btc (z) sha-512 digest', async function () {
      const digestMultibase = `z${toBase58(multihash(0x13, sha512(content)))}`;
      await expect(checkRelatedResourcesIntegrity({ id: url, digestMultibase })).resolves.toBeUndefined();
    });

    it('rejects a mismatching digest', async function () {
      const digestMultibase = `u${toBase64Url(multihash(0x12, sha256(new Uint8Array([1]))))}`;
      await expect(checkRelatedResourcesIntegrity({ id: url, digestMultibase }))
        .rejects.toThrow(/digestMultibase mismatch/);
    });

    it('rejects an invalid base58 digest', async function () {
      await expect(checkRelatedResourcesIntegrity({ id: url, digestMultibase: 'z0OIl' }))
        .rejects.toThrow(/unsupported or malformed digestMultibase/);
    });

    it('rejects a multihash with an unknown function code or wrong length', async function () {
      await expect(checkRelatedResourcesIntegrity({ id: url, digestMultibase: 'z11' }))
        .rejects.toThrow(/unsupported or malformed multihash/);
      await expect(checkRelatedResourcesIntegrity({ id: url, digestMultibase: `u${toBase64Url(Uint8Array.from([0x12, 0x20, 1, 2]))}` }))
        .rejects.toThrow(/unsupported or malformed multihash/);
    });

    it('rejects an unsupported multibase encoding', async function () {
      await expect(checkRelatedResourcesIntegrity({ id: url, digestMultibase: 'f1220abcd' }))
        .rejects.toThrow(/unsupported or malformed digestMultibase/);
    });
  });

  it('requires every provided digest to match', async function () {
    await expect(checkRelatedResourcesIntegrity({
      id: url,
      digestMultibase: [
        `u${toBase64Url(multihash(0x12, sha256(content)))}`,
        `u${toBase64Url(multihash(0x12, sha256(new Uint8Array([1]))))}`
      ]
    })).rejects.toThrow(/digestMultibase mismatch/);
  });

  it('requires every provided digest to match across mechanisms', async function () {
    await expect(checkRelatedResourcesIntegrity({
      id: url,
      digestSRI: `sha256-${toBase64(sha256(content))}`,
      digestMultibase: `u${toBase64Url(multihash(0x12, sha256(new Uint8Array([1]))))}`
    })).rejects.toThrow(/digestMultibase mismatch/);
  });

  it('fails when the resource is not retrievable over http(s)', async function () {
    await expect(checkRelatedResourcesIntegrity({ id: 'ipfs://abc', digestSRI: `sha256-${toBase64(sha256(content))}` }))
      .rejects.toThrow(/not retrievable over http/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('fails when the resource cannot be retrieved', async function () {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404 })));
    await expect(checkRelatedResourcesIntegrity({ id: url, digestSRI: `sha256-${toBase64(sha256(content))}` }))
      .rejects.toThrow(/could not be retrieved/);
  });

  it('verifies a real-world related resource against both digests', async function () {
    const fixture = readFileSync(resolve(__dirname, '../../fixtures/related-resources/credentials-v2.jsonld'));
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      arrayBuffer: async () => fixture.buffer.slice(fixture.byteOffset, fixture.byteOffset + fixture.byteLength)
    })));
    const relatedResource = {
      id: 'https://www.w3.org/ns/credentials/v2',
      digestSRI: 'sha384-l/HrjlBCNWyAX91hr6LFV2Y3heB5Tcr6IeE4/Tje8YyzYBM8IhqjHWiWpr8+ZbYU',
      digestMultibase: 'uEiBZlVztZpfWHgPyslVv6-UwirFoQoRvW1htfx963sknNA'
    };

    await expect(checkRelatedResourcesIntegrity(relatedResource)).resolves.toBeUndefined();
    await expect(checkRelatedResourcesIntegrity({ ...relatedResource, digestMultibase: 'uEiBZlVztZpfWHgPyslVv6-UwirFoQoRvW1htfx963sknMA' }))
      .rejects.toThrow(/digestMultibase mismatch/);
  });

  it('does not skip explicitly supplied empty digests', async function () {
    for (const resource of [
      { id: url, digestSRI: '' },
      { id: url, digestMultibase: '' },
      { id: url, digestMultibase: [] },
      { id: url, digestMultibase: [''] },
      { id: url, digestSRI: `sha256-${toBase64(sha256(content))}`, digestMultibase: [] }
    ]) {
      await expect(checkRelatedResourcesIntegrity(resource)).rejects.toThrow(/is empty or malformed/);
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it('does not fetch resources without a digest', async function () {
    await checkRelatedResourcesIntegrity([{ id: url }]);
    expect(fetch).not.toHaveBeenCalled();
  });
});

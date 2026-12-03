import type { IDidDocument } from '../../../models/DidDocument';
import { request } from '@blockcerts/explorer-lookup';
import DidResolver from '../valueObjects/didResolver';
import { isDidKey } from '../../verifier/useCases/getIssuerProfile';
import resolveDidKeyDocument from './resolveDidKeyDocument';
import resourceCache from '../../../helpers/resourceCache';

interface IUniversalResolverResponse {
  didResolutionMetadata?: any;
  didDocument: IDidDocument;
  didDocumentMetadata?: {
    method?: {
      published: boolean;
      recoveryMethod: string;
      updateCommitment: string;
    };
    canonicalId: string;
  };
}

export default async function resolve (didUri: string, didResolverUrl = DidResolver.url): Promise<IDidDocument> {
  if (isDidKey(didUri)) {
    const didDocument = await resolveDidKeyDocument(didUri);
    return didDocument;
  }
  // The resolver address is configuration, not data from a credential, so keep its scheme: a private resolver
  // on plain http would otherwise be rewritten to https and become unreachable.
  return await resourceCache.getOrFetch('didDocument', `${didResolverUrl}/${didUri}`, async () => {
    const universalResolverResponse: string = await request({
      url: `${didResolverUrl}/${didUri}`,
      forceHttp: didResolverUrl.startsWith('http://')
    });
    const parsedUniversalResolverResponse: IUniversalResolverResponse = JSON.parse(universalResolverResponse);
    return parsedUniversalResolverResponse.didDocument;
  });
}

import type { Issuer } from './Issuer';
import type { JsonLDContext } from './Blockcerts';
import type { CONTENT_MEDIA_TYPES } from './contentMediaTypes';

export interface VCProof {
  type: string;
  created: string;
  proofValue?: string;
  jws?: string;
  proofPurpose: string;
  domain?: string;
  challenge?: string;
  verificationMethod: string;
  chainedProofType?: string;
  previousProof?: any;
  cryptosuite?: string; // DataIntegrityProof spec
}

export function getVCProofVerificationMethod (proof: VCProof | VCProof[]): string {
  if (Array.isArray(proof)) {
    const initialProof: VCProof = proof.find(p => p.type !== 'ChainedProof2021');
    return initialProof.verificationMethod;
  }
  return proof.verificationMethod;
}

export function isVerifiablePresentation (credential: BlockcertsV3 | VerifiablePresentation): credential is VerifiablePresentation {
  return credential.type.includes('VerifiablePresentation');
}

export interface MultilingualVcField {
  '@value': string;
  '@language': string;
  '@direction'?: string;
}

export interface VerifiablePresentation {
  '@context': JsonLDContext;
  id?: string;
  type: string[];
  verifiableCredential?: BlockcertsV3[];
  holder?: string;
}

export interface VCObject {
  type: string;
  id?: string;
}

export interface VerifiableCredential {
  '@context': JsonLDContext;
  id: string;
  type: string[];
  credentialStatus?: VCCredentialStatus | VCCredentialStatus[];
  credentialSchema?: VCCredentialSchema | VCCredentialSchema[];
  relatedResource?: VCRelatedResource | VCRelatedResource[];
  issuer: string | Issuer;
  credentialSubject?: any | any[];
  expirationDate?: string;
  evidence?: VCObject | VCObject[];
  holder?: {
    type?: string;
    id?: string;
  };
  issued?: string;
  issuanceDate?: string;
  refreshService?: VCObject | VCObject[];
  termsOfUse?: VCObject | VCObject[];
  proof: VCProof | VCProof[];
  // VC V2
  validFrom?: string; // expect dateTime
  validUntil?: string; // expect dateTime
  name?: string | MultilingualVcField[];
  description?: string | MultilingualVcField[];
}

export interface BlockcertsV3Display {
  contentMediaType: CONTENT_MEDIA_TYPES;
  content: string;
  contentEncoding?: string;
}

export interface VCCredentialStatus {
  id: string;
  type: string;
  statusPurpose: string;
  statusListIndex: string;
  statusListCredential: string;
}

export interface VCRelatedResource {
  id: string;
  mediaType?: string;
  digestSRI?: string;
  digestMultibase?: string | string[];
}

export interface VCCredentialSchema {
  type: string;
  id: string;
}

// CredentialSubject can technically be anything the issuer wants, but we define a basic structure
export interface BlockcertsV3BasicCredentialSubject {
  id?: string;
  publicKey?: string;
  name?: string;
  type?: string;
  claim?: {
    type?: string;
    id?: string;
    name?: string;
    description?: string;
    criteria?: string;
  };
}

export interface BlockcertsV3 extends VerifiableCredential {
  credentialSubject: BlockcertsV3BasicCredentialSubject | BlockcertsV3BasicCredentialSubject[];
  metadata?: string;
  display?: BlockcertsV3Display;
  nonce?: string;
  /**
   * @deprecated v3 alpha only
   */
  metadataJson?: string;
}

export type UnsignedBlockcertsV3 = Omit<BlockcertsV3, 'proof'>;

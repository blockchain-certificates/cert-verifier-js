import { validator } from '@exodus/schemasafe';
import { request } from '@blockcerts/explorer-lookup';
import { VerifierError } from '../models';
import { ProblemDetailsType } from '../models/ProblemDetails';
import { SUB_STEPS } from '../domain/verifier/entities/verificationSteps';
import { getText } from '../domain/i18n/useCases';
import type { VCCredentialSchema } from '../models/BlockcertsV3';
import resourceCache from '../helpers/resourceCache';

export default async function checkCredentialSchemaConformity (credentialSubject: any | any[], credentialSchema: VCCredentialSchema | VCCredentialSchema[]): Promise<void> {
  if (!Array.isArray(credentialSchema)) {
    credentialSchema = [credentialSchema];
  }

  if (!Array.isArray(credentialSubject)) {
    credentialSubject = [credentialSubject];
  }

  for (const schemaInfo of credentialSchema) {
    // Parse inside the fetch, so a response that can't be parsed is never cached.
    const schema = await resourceCache.getOrFetch('credentialSchema', schemaInfo.id, async () => {
      const rawSchema = await request({ url: schemaInfo.id });
      try {
        return JSON.parse(rawSchema);
      } catch (e) {
        console.error(e);
        throw new VerifierError(SUB_STEPS.checkCredentialSchemaConformity, `Specified schema at url: ${schemaInfo.id} could not be parsed`, ProblemDetailsType.PARSING_ERROR);
      }
    });

    const validate = validator(schema);
    for (const subject of credentialSubject) {
      const result = validate(subject);
      if (!result) {
        throw new VerifierError(SUB_STEPS.checkCredentialSchemaConformity, getText('errors', 'checkCredentialSchemaConformity'), ProblemDetailsType.MALFORMED_VALUE_ERROR);
      }
    }
  }
}

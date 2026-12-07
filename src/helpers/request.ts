import { request as defaultRequest } from '@blockcerts/explorer-lookup';
import type { IRequestParameters } from '@blockcerts/explorer-lookup';

export type RequestResource =
  'issuerProfile' |
  'didDocument' |
  'credentialSchema' |
  'revocationList' |
  'statusList' |
  'statusListCache';

export interface RequestContext {
  resource: RequestResource;
}

export type RequestHandler = (
  parameters: IRequestParameters,
  context: RequestContext,
  next: (parameters: IRequestParameters) => Promise<string>
) => Promise<string>;

let requestHandler: RequestHandler | undefined;

// Process-wide, like the DID resolver URL: lets an integrator observe, cache or reroute the library's fetches.
// The handler receives the default request as `next`.
export function setRequestHandler (handler: RequestHandler | undefined): void {
  requestHandler = handler;
}

export default async function request (parameters: IRequestParameters, context: RequestContext): Promise<any> {
  if (requestHandler) {
    return await requestHandler(parameters, context, defaultRequest);
  }

  return await defaultRequest(parameters);
}

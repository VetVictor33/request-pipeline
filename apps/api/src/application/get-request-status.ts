import type { IngestedRequest } from '@request-pipeline/domain';
import type { RequestReader } from './ports.js';

export class GetRequestStatus {
  constructor(private readonly requests: RequestReader) {}

  /** Returns the request only if it belongs to the client asking for it. */
  execute(requestId: string, clientId: string): Promise<IngestedRequest | undefined> {
    return this.requests.findById(requestId, clientId);
  }
}

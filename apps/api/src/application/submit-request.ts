import { randomUUIDv7 } from 'node:crypto';
import { REQUEST_RECEIVED } from '@request-pipeline/domain';
import type { IngestionStore, StoredResponse } from './ports.js';
import { requestHash } from './request-hash.js';

export interface SubmitRequestCommand {
  readonly clientId: string;
  readonly idempotencyKey: string;
  readonly type: string;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly callbackUrl: string;
}

export type SubmitRequestResult =
  | { readonly outcome: 'accepted'; readonly response: StoredResponse }
  | { readonly outcome: 'replayed'; readonly response: StoredResponse }
  /** The key was already used with a different request body. */
  | { readonly outcome: 'key-reused' };

/**
 * Stores the request, its outbox event and the idempotency key in one transaction, so a request is
 * either fully accepted (and will be published) or not stored at all.
 */
export class SubmitRequest {
  constructor(private readonly store: IngestionStore) {}

  execute(command: SubmitRequestCommand): Promise<SubmitRequestResult> {
    const { clientId, idempotencyKey, type, payload, callbackUrl } = command;
    const hash = requestHash({ type, payload, callbackUrl });
    const requestId = randomUUIDv7();
    const response: StoredResponse = { requestId, status: 'received' };

    return this.store.inTransaction(async (tx) => {
      const existing = await tx.claimIdempotencyKey(clientId, idempotencyKey, hash, response);
      if (existing) {
        return existing.requestHash === hash
          ? { outcome: 'replayed', response: existing.response }
          : { outcome: 'key-reused' };
      }
      await tx.insertRequest({ id: requestId, clientId, type, payload, callbackUrl });
      await tx.addOutboxEvent({ id: randomUUIDv7(), type: REQUEST_RECEIVED, requestId });
      return { outcome: 'accepted', response };
    });
  }
}

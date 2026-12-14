import { randomUUIDv7 } from 'node:crypto';
import {
  PAYOUT,
  PAYOUT_RESERVED,
  payoutPayloadSchema,
  refuseReservation,
  type FailureReason,
} from '@request-pipeline/domain';
import { NotFoundError } from './errors.js';
import type { PayoutStore } from './ports.js';

/** Inbox key of this step. Stable across releases: renaming it would reprocess old messages. */
export const START_PAYOUT_CONSUMER = 'start-payout';

export interface StartPayoutCommand {
  /** Id of the message that triggered this step, claimed in the inbox. */
  readonly messageId: string;
  readonly requestId: string;
}

export type StartPayoutResult =
  | { readonly outcome: 'duplicate' }
  | { readonly outcome: 'reserved' }
  | { readonly outcome: 'failed'; readonly reason: FailureReason };

/**
 * Saga step 1, entirely in one database transaction: validate the request and hold the funds.
 *
 * - **Inbox:** the message id is claimed in the same transaction, so a redelivered message is
 *   skipped and the funds are held once, however many times the message arrives.
 * - **Pessimistic lock:** the account row stays locked from the read to the write, so two payouts
 *   on the same account cannot both see the same available balance.
 * - **Outbox:** the event for step 2 commits with the hold, or not at all.
 */
export class StartPayout {
  constructor(private readonly store: PayoutStore) {}

  execute({ messageId, requestId }: StartPayoutCommand): Promise<StartPayoutResult> {
    return this.store.inTransaction(async (tx): Promise<StartPayoutResult> => {
      if (!(await tx.claimMessage(START_PAYOUT_CONSUMER, messageId))) {
        return { outcome: 'duplicate' };
      }
      const request = await tx.findRequest(requestId);
      if (!request) {
        throw new NotFoundError('Request', requestId);
      }
      const fail = async (reason: FailureReason): Promise<StartPayoutResult> => {
        await tx.setRequestStatus(requestId, 'failed', reason);
        return { outcome: 'failed', reason };
      };

      if (request.type !== PAYOUT) return fail('unsupported_type');
      const payload = payoutPayloadSchema.safeParse(request.payload);
      if (!payload.success) return fail('invalid_payload');
      const payout = payload.data;

      const account = await tx.lockAccount(payout.accountId);
      const refusal = refuseReservation(account, request.clientId, payout);
      if (refusal) return fail(refusal);

      await tx.holdFunds(payout.accountId, payout.amount);
      await tx.insertPayout({
        requestId,
        accountId: payout.accountId,
        amount: payout.amount,
        currency: payout.currency,
        destination: payout.destination,
      });
      await tx.setRequestStatus(requestId, 'processing');
      await tx.addOutboxEvent({ id: randomUUIDv7(), type: PAYOUT_RESERVED, requestId });
      return { outcome: 'reserved' };
    });
  }
}

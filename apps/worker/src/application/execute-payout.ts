import type { PayoutState } from '@request-pipeline/domain';
import { ConcurrentUpdateError, NotFoundError } from './errors.js';
import type { PayoutProvider, PayoutStore } from './ports.js';

export type ExecutePayoutResult =
  | { readonly outcome: 'already-settled'; readonly state: PayoutState }
  | { readonly outcome: 'completed'; readonly reference: string }
  | { readonly outcome: 'compensated'; readonly reason: string };

/**
 * Saga step 2: ask the external provider to pay, then settle in one transaction. On acceptance the
 * held funds leave the account; on rejection the hold is released (the compensation of step 1).
 *
 * The provider call cannot be part of a database transaction, and holding a row lock (and a pooled
 * connection) while waiting seconds on HTTP would stall everyone else. So the payout is read without
 * a lock and the write checks its version instead (optimistic lock): if another delivery settled it
 * in the meantime, the write changes nothing and the step retries, then sees it already settled.
 * Calling the provider twice is safe because both calls carry the same idempotency key.
 */
export class ExecutePayout {
  constructor(
    private readonly store: PayoutStore,
    private readonly provider: PayoutProvider,
  ) {}

  async execute(requestId: string): Promise<ExecutePayoutResult> {
    const payout = await this.store.findPayout(requestId);
    if (!payout) {
      throw new NotFoundError('Payout', requestId);
    }
    if (payout.state !== 'reserved') {
      return { outcome: 'already-settled', state: payout.state };
    }

    const decision = await this.provider.send({
      idempotencyKey: payout.requestId,
      amount: payout.amount,
      currency: payout.currency,
      destination: payout.destination,
    });

    return this.store.inTransaction(async (tx): Promise<ExecutePayoutResult> => {
      const state = decision.accepted ? 'completed' : 'compensated';
      const reference = decision.accepted ? decision.reference : undefined;
      if (!(await tx.settlePayout(requestId, payout.version, state, reference))) {
        throw new ConcurrentUpdateError('Payout', requestId);
      }
      if (decision.accepted) {
        await tx.captureFunds(payout.accountId, payout.amount);
        await tx.setRequestStatus(requestId, 'completed');
        return { outcome: 'completed', reference: decision.reference };
      }
      await tx.releaseFunds(payout.accountId, payout.amount);
      await tx.setRequestStatus(requestId, 'failed', 'rejected_by_provider');
      return { outcome: 'compensated', reason: decision.reason };
    });
  }
}

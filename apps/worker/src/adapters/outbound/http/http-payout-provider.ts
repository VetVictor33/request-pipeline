import { z } from 'zod';
import { InvalidPayoutOrderError } from '../../../application/errors.js';
import type { PayoutOrder, PayoutOutcome, PayoutProvider } from '../../../application/ports.js';

const decisionSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('accepted'), reference: z.string().min(1) }),
  z.object({ status: z.literal('rejected'), reason: z.string().min(1) }),
]);

/** Statuses that mean "no decision yet, try again later". */
const RETRYABLE = new Set([408, 425, 429]);

/** Calls the payout provider's `POST /payouts` (see apps/payout-provider for the contract). */
export class HttpPayoutProvider implements PayoutProvider {
  constructor(
    private readonly baseUrl: string,
    private readonly timeoutMs: number,
  ) {}

  async send(order: PayoutOrder): Promise<PayoutOutcome> {
    // A timeout leaves the outcome unknown: the provider may have paid. The retry repeats the
    // idempotency key, so the provider answers with its original decision instead of paying twice.
    const response = await fetch(new URL('/payouts', this.baseUrl), {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': order.idempotencyKey },
      body: JSON.stringify({
        amount: order.amount,
        currency: order.currency,
        destination: order.destination,
      }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (response.status >= 400 && response.status < 500 && !RETRYABLE.has(response.status)) {
      throw new InvalidPayoutOrderError(
        `Payout provider refused the order with ${String(response.status)}: ${await response.text()}`,
      );
    }
    if (!response.ok) {
      throw new Error(`Payout provider answered ${String(response.status)}`);
    }
    const decision = decisionSchema.parse(await response.json());
    return decision.status === 'accepted'
      ? { accepted: true, reference: decision.reference }
      : { accepted: false, reason: decision.reason };
  }
}

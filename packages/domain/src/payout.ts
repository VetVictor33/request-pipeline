import { z } from 'zod';

/** Request type: send money from one of the client's accounts to an external destination. */
export const PAYOUT = 'payout';

/** Amounts are integers in the currency's minor unit (e.g. cents), so no rounding ever happens. */
export const payoutPayloadSchema = z.object({
  accountId: z.uuid().describe('Account the money leaves from. Must belong to the client.'),
  amount: z.int().positive().max(Number.MAX_SAFE_INTEGER).describe('In minor units, e.g. cents.'),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .describe('ISO 4217 code. Must match the account.'),
  destination: z.string().min(1).max(140).describe('Where the provider sends the money.'),
});

export type PayoutPayload = z.infer<typeof payoutPayloadSchema>;

export interface Account {
  readonly id: string;
  readonly clientId: string;
  readonly currency: string;
  /** Money in the account, in minor units. */
  readonly balance: number;
  /** Part of the balance held by payouts that are still in progress. */
  readonly reserved: number;
}

/**
 * Saga states. `reserved`: funds held, provider not yet confirmed. `completed`: provider accepted and
 * the funds left the account. `compensated`: provider rejected and the hold was released.
 */
export const PAYOUT_STATES = ['reserved', 'completed', 'compensated'] as const;

export type PayoutState = (typeof PAYOUT_STATES)[number];

export function isPayoutState(value: string): value is PayoutState {
  return (PAYOUT_STATES as readonly string[]).includes(value);
}

/** Why a request ended as `failed`. Exposed to the client, so it never carries internal details. */
export const FAILURE_REASONS = [
  'unsupported_type',
  'invalid_payload',
  'account_not_found',
  'currency_mismatch',
  'insufficient_funds',
  'rejected_by_provider',
] as const;

export type FailureReason = (typeof FAILURE_REASONS)[number];

export function isFailureReason(value: string): value is FailureReason {
  return (FAILURE_REASONS as readonly string[]).includes(value);
}

/**
 * Decides whether `payout` can hold funds on `account`. Returns the refusal reason, or `undefined`
 * if it can. An account of another client is reported as not found, so its existence never leaks.
 */
export function refuseReservation(
  account: Account | undefined,
  clientId: string,
  payout: PayoutPayload,
): FailureReason | undefined {
  if (account?.clientId !== clientId) return 'account_not_found';
  if (account.currency !== payout.currency) return 'currency_mismatch';
  if (account.balance - account.reserved < payout.amount) return 'insufficient_funds';
  return undefined;
}

/** Published once funds are held; tells the worker to call the payout provider. */
export const PAYOUT_RESERVED = 'payout.reserved.v1';

import type { Account, FailureReason, PayoutState, RequestStatus } from '@request-pipeline/domain';

/** A request as the worker reads it. The payload is still unchecked JSON. */
export interface StoredRequest {
  readonly id: string;
  readonly clientId: string;
  readonly type: string;
  readonly payload: unknown;
  readonly status: RequestStatus;
}

export interface Payout {
  readonly requestId: string;
  readonly accountId: string;
  readonly amount: number;
  readonly currency: string;
  readonly destination: string;
  readonly state: PayoutState;
  /** Optimistic lock: incremented by every update. */
  readonly version: number;
}

export interface OutboxEvent {
  readonly id: string;
  readonly type: string;
  readonly requestId: string;
}

/** Reads and writes that commit or roll back together. */
export interface PayoutTransaction {
  /**
   * Records that `consumer` processed `messageId` (inbox). Returns false if it already did, in which
   * case the caller must skip the message. A concurrent claim of the same message waits until the
   * first transaction finishes.
   */
  claimMessage(consumer: string, messageId: string): Promise<boolean>;
  findRequest(requestId: string): Promise<StoredRequest | undefined>;
  /** Reads the account and locks its row until the transaction ends (pessimistic lock). */
  lockAccount(accountId: string): Promise<Account | undefined>;
  holdFunds(accountId: string, amount: number): Promise<void>;
  /** Takes held funds out of the account: the payout went through. */
  captureFunds(accountId: string, amount: number): Promise<void>;
  /** Gives held funds back: the payout was rejected (compensation). */
  releaseFunds(accountId: string, amount: number): Promise<void>;
  insertPayout(payout: Omit<Payout, 'state' | 'version'>): Promise<void>;
  /**
   * Moves the payout to `state` only if its version is still `expectedVersion` (optimistic lock).
   * Returns false if someone else updated it first.
   */
  settlePayout(
    requestId: string,
    expectedVersion: number,
    state: Exclude<PayoutState, 'reserved'>,
    providerReference: string | undefined,
  ): Promise<boolean>;
  setRequestStatus(
    requestId: string,
    status: RequestStatus,
    failureReason?: FailureReason,
  ): Promise<void>;
  addOutboxEvent(event: OutboxEvent): Promise<void>;
}

export interface PayoutStore {
  inTransaction<T>(work: (tx: PayoutTransaction) => Promise<T>): Promise<T>;
  /** Reads a payout without locking it. */
  findPayout(requestId: string): Promise<Payout | undefined>;
}

export interface PayoutOrder {
  /** Same key on every attempt, so the provider pays at most once however often we retry. */
  readonly idempotencyKey: string;
  readonly amount: number;
  readonly currency: string;
  readonly destination: string;
}

export type PayoutOutcome =
  | { readonly accepted: true; readonly reference: string }
  | { readonly accepted: false; readonly reason: string };

/**
 * The external payout provider. Resolves with the provider's decision. Rejects when there is no
 * decision (timeout, provider down): the call must be retried, with the same idempotency key.
 */
export interface PayoutProvider {
  send(order: PayoutOrder): Promise<PayoutOutcome>;
}

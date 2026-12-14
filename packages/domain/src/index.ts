import type { FailureReason } from './payout.js';

export * from './payout.js';

export const REQUEST_STATUSES = ['received', 'processing', 'completed', 'failed'] as const;

export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export function isRequestStatus(value: string): value is RequestStatus {
  return (REQUEST_STATUSES as readonly string[]).includes(value);
}

/** A request accepted by the API, to be processed asynchronously. */
export interface IngestedRequest {
  readonly id: string;
  readonly clientId: string;
  readonly type: string;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly callbackUrl: string;
  readonly status: RequestStatus;
  /** Set only when `status` is `failed`. */
  readonly failureReason?: FailureReason;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** Event types carry their schema version; a breaking change to the data means a new version. */
export const REQUEST_RECEIVED = 'request.received.v1';

/** Outbox event written in the same transaction as the request it announces. */
export interface RequestReceivedEvent {
  readonly id: string;
  readonly type: typeof REQUEST_RECEIVED;
  readonly requestId: string;
}

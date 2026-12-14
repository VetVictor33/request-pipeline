export interface PendingEvent {
  readonly id: string;
  readonly type: string;
  /** Service that produced the event, e.g. `request-pipeline/api`. */
  readonly source: string;
  readonly payload: unknown;
  readonly createdAt: Date;
}

export interface OutboxBatch {
  /** Locks up to `limit` unpublished events, oldest first, skipping rows other relays hold. */
  claim(limit: number): Promise<readonly PendingEvent[]>;
  markPublished(ids: readonly string[]): Promise<void>;
}

export interface OutboxStore {
  /** Runs `work` in one transaction; locks are released when it commits or rolls back. */
  inTransaction<T>(work: (batch: OutboxBatch) => Promise<T>): Promise<T>;
}

export interface RequestStatusStore {
  /**
   * Marks the request completed. Idempotent: completing an already completed request changes
   * nothing. Returns false if the request does not exist.
   */
  markCompleted(requestId: string): Promise<boolean>;
}

/** The message points to a request or payout that does not exist. Retrying cannot fix it. */
export class NotFoundError extends Error {
  constructor(what: string, id: string) {
    super(`${what} ${id} not found`);
    this.name = 'NotFoundError';
  }
}

/** The provider refused the call itself (not the payout), e.g. a malformed order. A bug on our side. */
export class InvalidPayoutOrderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidPayoutOrderError';
  }
}

/**
 * Another writer changed the row between our read and our write (optimistic lock conflict). Retrying
 * reads the new state and decides again.
 */
export class ConcurrentUpdateError extends Error {
  constructor(what: string, id: string) {
    super(`${what} ${id} was updated concurrently`);
    this.name = 'ConcurrentUpdateError';
  }
}

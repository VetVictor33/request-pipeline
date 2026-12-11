import type { RequestStatusStore } from './ports.js';

export class RequestNotFoundError extends Error {
  constructor(requestId: string) {
    super(`Request ${requestId} not found`);
    this.name = 'RequestNotFoundError';
  }
}

/**
 * Processes an accepted request. Placeholder until Phase 3 (transactional processing): it only marks
 * the request completed, in a way that is safe to repeat when a message is delivered twice.
 */
export class ProcessRequest {
  constructor(private readonly requests: RequestStatusStore) {}

  async execute(requestId: string): Promise<void> {
    if (!(await this.requests.markCompleted(requestId))) {
      throw new RequestNotFoundError(requestId);
    }
  }
}

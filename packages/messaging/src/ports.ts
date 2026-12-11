import type { CloudEvent } from './cloud-event.js';

export interface MessagePublisher {
  /** Resolves only once the broker has confirmed every event; rejects if any was not stored. */
  publish(events: readonly CloudEvent[]): Promise<void>;
}

/**
 * Handles one event. Resolving acknowledges it. Throwing a `PermanentError` sends it straight to the
 * dead-letter queue; any other error schedules a retry with backoff.
 */
export type MessageHandler = (event: CloudEvent) => Promise<void>;

/** A failure that retrying cannot fix (invalid message, unknown version, missing entity). */
export class PermanentError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'PermanentError';
  }
}

export interface MessageConsumer {
  start(handler: MessageHandler): Promise<void>;
  /** Stops receiving new messages and waits for in-flight handlers to finish. */
  stop(): Promise<void>;
}

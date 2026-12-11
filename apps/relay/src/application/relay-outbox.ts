import type { CloudEvent, MessagePublisher } from '@request-pipeline/messaging';
import type { OutboxStore, PendingEvent } from './ports.js';

export const EVENT_SOURCE = 'request-pipeline/api';

export function toCloudEvent(event: PendingEvent): CloudEvent {
  return {
    specversion: '1.0',
    id: event.id,
    source: EVENT_SOURCE,
    type: event.type,
    time: event.createdAt.toISOString(),
    datacontenttype: 'application/json',
    data: event.payload,
  };
}

/**
 * Moves one batch of outbox events to the broker. Rows are marked as published only after the broker
 * confirms them, in the same transaction that locked them. A crash in between means the batch is sent
 * again (a duplicate), never lost.
 */
export class RelayOutbox {
  constructor(
    private readonly store: OutboxStore,
    private readonly publisher: MessagePublisher,
    private readonly batchSize: number,
  ) {}

  /** Returns how many events were published. */
  relayBatch(): Promise<number> {
    return this.store.inTransaction(async (batch) => {
      const events = await batch.claim(this.batchSize);
      if (events.length === 0) return 0;
      await this.publisher.publish(events.map(toCloudEvent));
      await batch.markPublished(events.map((event) => event.id));
      return events.length;
    });
  }
}

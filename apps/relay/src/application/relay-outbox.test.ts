import type { CloudEvent, MessagePublisher } from '@request-pipeline/messaging';
import { describe, expect, it } from 'vitest';
import type { OutboxBatch, OutboxStore, PendingEvent } from './ports.js';
import { RelayOutbox } from './relay-outbox.js';

class FakeOutbox implements OutboxStore {
  published: string[] = [];
  constructor(public pending: PendingEvent[]) {}

  async inTransaction<T>(work: (batch: OutboxBatch) => Promise<T>): Promise<T> {
    const marked: string[] = [];
    const result = await work({
      claim: (limit) => Promise.resolve(this.pending.slice(0, limit)),
      markPublished: (ids) => {
        marked.push(...ids);
        return Promise.resolve();
      },
    });
    // Commit: only reached when work resolved.
    this.published.push(...marked);
    this.pending = this.pending.filter((e) => !marked.includes(e.id));
    return result;
  }
}

const pending = (id: string): PendingEvent => ({
  id,
  type: 'request.received.v1',
  source: 'request-pipeline/api',
  payload: { requestId: id },
  createdAt: new Date('2026-12-11T00:00:00Z'),
});

describe('RelayOutbox', () => {
  it('publishes a batch as CloudEvents and marks it published', async () => {
    const store = new FakeOutbox([pending('a'), pending('b'), pending('c')]);
    const sent: CloudEvent[] = [];
    const publisher: MessagePublisher = {
      publish: (events) => {
        sent.push(...events);
        return Promise.resolve();
      },
    };

    expect(await new RelayOutbox(store, publisher, 2).relayBatch()).toBe(2);
    expect(store.published).toEqual(['a', 'b']);
    expect(sent[0]).toEqual({
      specversion: '1.0',
      id: 'a',
      source: 'request-pipeline/api',
      type: 'request.received.v1',
      time: '2026-12-11T00:00:00.000Z',
      datacontenttype: 'application/json',
      data: { requestId: 'a' },
    });
  });

  it('marks nothing when the broker does not confirm', async () => {
    const store = new FakeOutbox([pending('a')]);
    const publisher: MessagePublisher = { publish: () => Promise.reject(new Error('broker down')) };

    await expect(new RelayOutbox(store, publisher, 10).relayBatch()).rejects.toThrow('broker down');
    expect(store.published).toEqual([]);
    expect(store.pending).toHaveLength(1);
  });

  it('does nothing when the outbox is empty', async () => {
    const publisher: MessagePublisher = { publish: () => Promise.reject(new Error('unexpected')) };
    expect(await new RelayOutbox(new FakeOutbox([]), publisher, 10).relayBatch()).toBe(0);
  });
});

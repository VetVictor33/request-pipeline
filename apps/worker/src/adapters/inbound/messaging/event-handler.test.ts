import { PermanentError, type CloudEvent } from '@request-pipeline/messaging';
import { describe, expect, it } from 'vitest';
import type { RequestStatusStore } from '../../../application/ports.js';
import { ProcessRequest } from '../../../application/process-request.js';
import { eventHandler } from './event-handler.js';

const requestId = '01900000-0000-7000-8000-000000000001';

const event = (type: string, data: unknown): CloudEvent => ({
  specversion: '1.0',
  id: 'e1',
  source: 'test',
  type,
  time: '2026-12-11T00:00:00Z',
  datacontenttype: 'application/json',
  data,
});

function handlerWith(store: RequestStatusStore) {
  return eventHandler(new ProcessRequest(store));
}

const completes: RequestStatusStore = { markCompleted: () => Promise.resolve(true) };

describe('worker event handler', () => {
  it('processes request.received.v1', async () => {
    const completed: string[] = [];
    const handler = handlerWith({
      markCompleted: (id) => {
        completed.push(id);
        return Promise.resolve(true);
      },
    });
    await handler(event('request.received.v1', { requestId }));
    expect(completed).toEqual([requestId]);
  });

  it('rejects unknown types and versions permanently', async () => {
    await expect(
      handlerWith(completes)(event('request.received.v2', { requestId })),
    ).rejects.toBeInstanceOf(PermanentError);
  });

  it('rejects invalid data permanently', async () => {
    await expect(
      handlerWith(completes)(event('request.received.v1', { requestId: 'nope' })),
    ).rejects.toBeInstanceOf(PermanentError);
  });

  it('rejects events for requests that do not exist permanently', async () => {
    const missing: RequestStatusStore = { markCompleted: () => Promise.resolve(false) };
    await expect(
      handlerWith(missing)(event('request.received.v1', { requestId })),
    ).rejects.toBeInstanceOf(PermanentError);
  });

  it('lets transient errors through so they are retried', async () => {
    const down: RequestStatusStore = { markCompleted: () => Promise.reject(new Error('db down')) };
    const failure = handlerWith(down)(event('request.received.v1', { requestId }));
    await expect(failure).rejects.toThrow('db down');
    await expect(failure).rejects.not.toBeInstanceOf(PermanentError);
  });
});

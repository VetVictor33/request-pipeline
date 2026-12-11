import { describe, expect, it } from 'vitest';
import { SubmitRequest } from './submit-request.js';
import { InMemoryIngestionStore } from './testing/in-memory-ingestion-store.js';

const command = {
  clientId: 'client-a',
  idempotencyKey: 'key-1',
  type: 'payment.capture',
  payload: { amount: 100 },
  callbackUrl: 'https://example.com/hook',
};

describe('SubmitRequest', () => {
  it('stores the request and its outbox event', async () => {
    const store = new InMemoryIngestionStore();
    const result = await new SubmitRequest(store).execute(command);

    expect(result.outcome).toBe('accepted');
    if (result.outcome !== 'accepted') return;
    expect(store.requests.get(result.response.requestId)?.status).toBe('received');
    expect(store.outbox).toEqual([
      expect.objectContaining({
        type: 'request.received.v1',
        requestId: result.response.requestId,
      }),
    ]);
  });

  it('replays the first response for the same key and body', async () => {
    const store = new InMemoryIngestionStore();
    const submit = new SubmitRequest(store);
    const first = await submit.execute(command);
    const second = await submit.execute({ ...command, payload: { amount: 100 } });

    expect(second).toEqual({
      outcome: 'replayed',
      response: first.outcome === 'accepted' && first.response,
    });
    expect(store.requests.size).toBe(1);
    expect(store.outbox).toHaveLength(1);
  });

  it('rejects the same key with a different body', async () => {
    const store = new InMemoryIngestionStore();
    const submit = new SubmitRequest(store);
    await submit.execute(command);

    expect(await submit.execute({ ...command, payload: { amount: 999 } })).toEqual({
      outcome: 'key-reused',
    });
  });

  it('scopes keys per client', async () => {
    const store = new InMemoryIngestionStore();
    const submit = new SubmitRequest(store);
    await submit.execute(command);

    expect((await submit.execute({ ...command, clientId: 'client-b' })).outcome).toBe('accepted');
  });
});

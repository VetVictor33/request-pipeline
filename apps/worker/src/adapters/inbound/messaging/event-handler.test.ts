import { PermanentError, type CloudEvent } from '@request-pipeline/messaging';
import { describe, expect, it } from 'vitest';
import { InvalidPayoutOrderError, NotFoundError } from '../../../application/errors.js';
import type { ExecutePayout } from '../../../application/execute-payout.js';
import type { StartPayout } from '../../../application/start-payout.js';
import { payoutReservedHandler, requestReceivedHandler } from './event-handler.js';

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

const startPayout = (execute: StartPayout['execute']) => ({ execute });
const executePayout = (execute: ExecutePayout['execute']) => ({ execute });

describe('worker event handlers', () => {
  it('passes the message id to step 1, for the inbox', async () => {
    const calls: unknown[] = [];
    const handler = requestReceivedHandler(
      startPayout((command) => {
        calls.push(command);
        return Promise.resolve({ outcome: 'reserved' });
      }),
    );
    await handler(event('request.received.v1', { requestId }));
    expect(calls).toEqual([{ messageId: 'e1', requestId }]);
  });

  it('routes payout.reserved.v1 to step 2', async () => {
    const calls: string[] = [];
    const handler = payoutReservedHandler(
      executePayout((id) => {
        calls.push(id);
        return Promise.resolve({ outcome: 'completed', reference: 'po_1' });
      }),
    );
    await handler(event('payout.reserved.v1', { requestId }));
    expect(calls).toEqual([requestId]);
  });

  const unused = startPayout(() => Promise.reject(new Error('unexpected')));

  it('rejects unknown types and versions permanently', async () => {
    await expect(
      requestReceivedHandler(unused)(event('request.received.v2', { requestId })),
    ).rejects.toBeInstanceOf(PermanentError);
  });

  it('rejects invalid data permanently', async () => {
    await expect(
      requestReceivedHandler(unused)(event('request.received.v1', { requestId: 'nope' })),
    ).rejects.toBeInstanceOf(PermanentError);
  });

  it.each([new NotFoundError('Request', requestId), new InvalidPayoutOrderError('bad order')])(
    'turns %s into a permanent failure',
    async (error) => {
      const handler = payoutReservedHandler(executePayout(() => Promise.reject(error)));
      await expect(handler(event('payout.reserved.v1', { requestId }))).rejects.toBeInstanceOf(
        PermanentError,
      );
    },
  );

  it('lets transient errors through so they are retried', async () => {
    const handler = requestReceivedHandler(startPayout(() => Promise.reject(new Error('db down'))));
    const failure = handler(event('request.received.v1', { requestId }));
    await expect(failure).rejects.toThrow('db down');
    await expect(failure).rejects.not.toBeInstanceOf(PermanentError);
  });
});

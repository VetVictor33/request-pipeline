// Broker behaviour against a real RabbitMQ (requires Docker).
import { setTimeout as sleep } from 'node:timers/promises';
import { RabbitMQContainer, type StartedRabbitMQContainer } from '@testcontainers/rabbitmq';
import { connect, type AmqpConnectionManager } from 'amqp-connection-manager';
import { connect as rawConnect } from 'amqplib';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { CloudEvent } from '../cloud-event.js';
import { PermanentError, type MessageHandler } from '../ports.js';
import { listDeadLetters, replayDeadLetters } from './dead-letters.js';
import { RabbitMqConsumer } from './rabbitmq-consumer.js';
import { RabbitMqPublisher } from './rabbitmq-publisher.js';
import { deadLetterQueue, UNROUTED_QUEUE, REQUEST_RECEIVED_SUBSCRIPTION } from './topology.js';

let rabbit: StartedRabbitMQContainer;
let url: string;
const cleanup: (() => Promise<void>)[] = [];

beforeAll(async () => {
  rabbit = await new RabbitMQContainer('rabbitmq:4.4-management-alpine').start();
  url = rabbit.getAmqpUrl();
}, 180_000);

afterEach(async () => {
  while (cleanup.length > 0) await cleanup.pop()?.();
  // Each test starts from empty queues.
  const connection = await rawConnect(url);
  const channel = await connection.createChannel();
  for (const queue of [
    REQUEST_RECEIVED_SUBSCRIPTION.queue,
    deadLetterQueue(REQUEST_RECEIVED_SUBSCRIPTION.queue),
    UNROUTED_QUEUE,
  ]) {
    await channel.purgeQueue(queue).catch(() => undefined);
  }
  await connection.close();
});

afterAll(async () => {
  await rabbit.stop();
});

function broker(): AmqpConnectionManager {
  const connection = connect(url);
  cleanup.push(() => connection.close());
  return connection;
}

function event(id: string, type = 'request.received.v1'): CloudEvent {
  return {
    specversion: '1.0',
    id,
    source: 'test',
    type,
    time: new Date().toISOString(),
    datacontenttype: 'application/json',
    data: { requestId: '01900000-0000-7000-8000-000000000001' },
  };
}

async function startConsumer(handler: MessageHandler, prefetch = 10): Promise<RabbitMqConsumer> {
  const consumer = new RabbitMqConsumer(broker(), REQUEST_RECEIVED_SUBSCRIPTION, {
    prefetch,
    retryDelaysMs: [50, 100, 150],
    jitterRatio: 0.2,
  });
  await consumer.start(handler);
  cleanup.push(() => consumer.stop());
  return consumer;
}

async function publish(...events: CloudEvent[]): Promise<void> {
  const publisher = new RabbitMqPublisher(broker(), { publishTimeoutMs: 5000 });
  await publisher.publish(events);
  await publisher.close();
}

async function queueDepth(queue: string): Promise<number> {
  const connection = await rawConnect(url);
  const channel = await connection.createChannel();
  const { messageCount } = await channel.checkQueue(queue);
  await connection.close();
  return messageCount;
}

describe('RabbitMQ consumer', () => {
  it('delivers a published event and acks it', async () => {
    const received: string[] = [];
    await startConsumer((e) => {
      received.push(e.id);
      return Promise.resolve();
    });
    await publish(event('e1'));
    await expect.poll(() => received).toEqual(['e1']);
  });

  it('retries transient failures with backoff until they succeed', async () => {
    let calls = 0;
    await startConsumer(() => {
      calls++;
      return calls < 3 ? Promise.reject(new Error('database timeout')) : Promise.resolve();
    });
    await publish(event('flaky'));
    await expect.poll(() => calls, { timeout: 5000 }).toBe(3);
    await sleep(300);
    expect(calls).toBe(3);
    expect(await queueDepth(deadLetterQueue(REQUEST_RECEIVED_SUBSCRIPTION.queue))).toBe(0);
  });

  it('dead-letters a message once its retries run out, with the reason', async () => {
    let calls = 0;
    await startConsumer(() => {
      calls++;
      return Promise.reject(new Error('still broken'));
    });
    await publish(event('doomed'));
    await expect
      .poll(() => queueDepth(deadLetterQueue(REQUEST_RECEIVED_SUBSCRIPTION.queue)), {
        timeout: 5000,
      })
      .toBe(1);
    expect(calls).toBe(4); // first attempt + 3 retries

    expect(await listDeadLetters(url, REQUEST_RECEIVED_SUBSCRIPTION.queue)).toEqual([
      expect.objectContaining({ messageId: 'doomed', retries: 3, error: 'still broken' }),
    ]);
  });

  it('dead-letters permanent failures without retrying', async () => {
    let calls = 0;
    await startConsumer(() => {
      calls++;
      return Promise.reject(new PermanentError('unknown version'));
    });
    await publish(event('bad-version', 'request.received.v9'));
    await expect
      .poll(() => queueDepth(deadLetterQueue(REQUEST_RECEIVED_SUBSCRIPTION.queue)))
      .toBe(1);
    expect(calls).toBe(1);
  });

  it('dead-letters messages that are not valid CloudEvents', async () => {
    await startConsumer(() => Promise.resolve());
    const connection = await rawConnect(url);
    const channel = await connection.createConfirmChannel();
    channel.publish('events', 'request.received.v1', Buffer.from('not json'), { persistent: true });
    await channel.waitForConfirms();
    await connection.close();
    await expect
      .poll(() => queueDepth(deadLetterQueue(REQUEST_RECEIVED_SUBSCRIPTION.queue)))
      .toBe(1);
  });

  it('replays dead letters back to the consumer', async () => {
    let fail = true;
    const succeeded: string[] = [];
    await startConsumer((e) => {
      if (fail) return Promise.reject(new PermanentError('bug'));
      succeeded.push(e.id);
      return Promise.resolve();
    });
    await publish(event('replay-me'), event('leave-me'));
    await expect
      .poll(() => queueDepth(deadLetterQueue(REQUEST_RECEIVED_SUBSCRIPTION.queue)))
      .toBe(2);

    fail = false; // "the bug is fixed"
    expect(
      await replayDeadLetters(url, REQUEST_RECEIVED_SUBSCRIPTION.queue, new Set(['replay-me'])),
    ).toBe(1);
    await expect.poll(() => succeeded).toEqual(['replay-me']);
    expect(await queueDepth(deadLetterQueue(REQUEST_RECEIVED_SUBSCRIPTION.queue))).toBe(1);
  });

  it('never holds more unacknowledged messages than the prefetch', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    await startConsumer(async () => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await sleep(50);
      inFlight--;
    }, 2);
    await publish(...Array.from({ length: 8 }, (_, i) => event(`p${String(i)}`)));
    await expect
      .poll(() => queueDepth(REQUEST_RECEIVED_SUBSCRIPTION.queue), { timeout: 5000 })
      .toBe(0);
    await sleep(100);
    expect(maxInFlight).toBe(2);
  });

  it('redelivers an unacknowledged message when its consumer dies', async () => {
    const firstBroker = connect(url);
    const crashing = new RabbitMqConsumer(firstBroker, REQUEST_RECEIVED_SUBSCRIPTION, {
      prefetch: 1,
      retryDelaysMs: [],
      jitterRatio: 0,
    });
    let firstGotIt = false;
    await crashing.start(() => {
      firstGotIt = true;
      return new Promise(() => undefined); // never finishes, never acks
    });
    await publish(event('survivor'));
    await expect.poll(() => firstGotIt).toBe(true);
    await firstBroker.close(); // the worker process "dies"

    const received: string[] = [];
    await startConsumer((e) => {
      received.push(e.id);
      return Promise.resolve();
    });
    await expect.poll(() => received).toEqual(['survivor']);
  });
});

describe('topology', () => {
  it('keeps events no queue listens to instead of dropping them', async () => {
    await publish(event('orphan', 'nobody.listens.v1'));
    await expect.poll(() => queueDepth(UNROUTED_QUEUE)).toBe(1);
  });
});

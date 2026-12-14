import type { Channel } from 'amqplib';

/** Every event is published here, with its versioned type as routing key. */
export const EVENTS_EXCHANGE = 'events';
/** Receives events no queue is bound to, so a routing mistake never drops a message. */
export const UNROUTED_EXCHANGE = 'events.unrouted';
export const UNROUTED_QUEUE = 'events.unrouted';

export interface Subscription {
  /** Queue the consumer reads from. */
  readonly queue: string;
  /** Routing key patterns (topic exchange syntax) bound to the queue. */
  readonly bindings: readonly string[];
}

// Single definition of who listens to what. Producers and consumers both declare it.

/** Worker step 1: validate the request and reserve funds (database only, fast). */
export const REQUEST_RECEIVED_SUBSCRIPTION: Subscription = {
  queue: 'worker.request-received',
  bindings: ['request.received.*'],
};

/**
 * Worker step 2: call the payout provider and settle. Its own queue, so slow or failing provider
 * calls retry and dead-letter on their own without holding back step 1.
 */
export const PAYOUT_RESERVED_SUBSCRIPTION: Subscription = {
  queue: 'worker.payout-reserved',
  bindings: ['payout.reserved.*'],
};

export const SUBSCRIPTIONS: readonly Subscription[] = [
  REQUEST_RECEIVED_SUBSCRIPTION,
  PAYOUT_RESERVED_SUBSCRIPTION,
];

export const deadLetterQueue = (queue: string): string => `${queue}.dlq`;
export const retryQueue = (queue: string, attempt: number): string =>
  `${queue}.retry.${String(attempt)}`;

/** Messages redelivered this many times (e.g. the consumer keeps crashing) are dead-lettered. */
const DELIVERY_LIMIT = 5;

const quorum = { 'x-queue-type': 'quorum' };

/** Dead-letters to `target` through the default exchange, without losing messages on the way. */
const deadLetterTo = (target: string) => ({
  'x-dead-letter-exchange': '',
  'x-dead-letter-routing-key': target,
  'x-dead-letter-strategy': 'at-least-once',
  'x-overflow': 'reject-publish',
});

/** Declares exchanges, queues and bindings. Idempotent, so every service can run it on connect. */
export async function assertTopology(channel: Channel): Promise<void> {
  await channel.assertExchange(UNROUTED_EXCHANGE, 'fanout', { durable: true });
  await channel.assertQueue(UNROUTED_QUEUE, { durable: true, arguments: quorum });
  await channel.bindQueue(UNROUTED_QUEUE, UNROUTED_EXCHANGE, '');
  await channel.assertExchange(EVENTS_EXCHANGE, 'topic', {
    durable: true,
    alternateExchange: UNROUTED_EXCHANGE,
  });

  for (const { queue, bindings } of SUBSCRIPTIONS) {
    await channel.assertQueue(deadLetterQueue(queue), { durable: true, arguments: quorum });
    await channel.assertQueue(queue, {
      durable: true,
      arguments: {
        ...quorum,
        ...deadLetterTo(deadLetterQueue(queue)),
        'x-delivery-limit': DELIVERY_LIMIT,
      },
    });
    for (const pattern of bindings) {
      await channel.bindQueue(queue, EVENTS_EXCHANGE, pattern);
    }
  }
}

/**
 * Declares one retry queue per attempt. Nobody consumes them: each message waits for its own
 * expiration (the backoff delay) and is then dead-lettered back to the main queue.
 */
export async function assertRetryQueues(
  channel: Channel,
  queue: string,
  attempts: number,
): Promise<void> {
  for (let attempt = 1; attempt <= attempts; attempt++) {
    await channel.assertQueue(retryQueue(queue, attempt), {
      durable: true,
      arguments: { ...quorum, ...deadLetterTo(queue) },
    });
  }
}

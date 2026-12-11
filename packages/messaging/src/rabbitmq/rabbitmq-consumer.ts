import type { AmqpConnectionManager, ChannelWrapper } from 'amqp-connection-manager';
import type { ConfirmChannel, ConsumeMessage } from 'amqplib';
import { decodeEvent } from '../cloud-event.js';
import { PermanentError, type MessageConsumer, type MessageHandler } from '../ports.js';
import { ERROR_HEADER, FAILED_AT_HEADER, RETRY_COUNT_HEADER, retryCount } from './headers.js';
import {
  assertRetryQueues,
  assertTopology,
  deadLetterQueue,
  retryQueue,
  type Subscription,
} from './topology.js';

export interface ConsumerOptions {
  /** Maximum unacknowledged messages this consumer holds at once. */
  readonly prefetch: number;
  /** Delay before each retry; its length is the number of retries. */
  readonly retryDelaysMs: readonly number[];
  /** Random spread applied to each delay, e.g. 0.2 for ±20%. */
  readonly jitterRatio: number;
  readonly onError?: (error: unknown, context: Record<string, unknown>) => void;
}

/** Applies ±ratio random jitter so messages that failed together do not retry together. */
export function withJitter(
  delayMs: number,
  ratio: number,
  random: () => number = Math.random,
): number {
  return Math.max(0, Math.round(delayMs * (1 + ratio * (2 * random() - 1))));
}

/**
 * Consumes a subscription with manual acks and prefetch. Failed messages are republished to a retry
 * queue with exponential backoff and jitter; when retries run out, or the failure is permanent, they
 * go to the dead-letter queue with the error in their headers.
 */
export class RabbitMqConsumer implements MessageConsumer {
  private channel: ChannelWrapper | undefined;
  private readonly inFlight = new Set<Promise<void>>();

  constructor(
    private readonly connection: AmqpConnectionManager,
    private readonly subscription: Subscription,
    private readonly options: ConsumerOptions,
  ) {}

  async start(handler: MessageHandler): Promise<void> {
    const { queue } = this.subscription;
    const channel = this.connection.createChannel({
      confirm: true,
      setup: async (setupChannel: ConfirmChannel) => {
        await assertTopology(setupChannel);
        await assertRetryQueues(setupChannel, queue, this.options.retryDelaysMs.length);
      },
    });
    this.channel = channel;
    await channel.consume(
      queue,
      (message) => {
        const task = this.handle(channel, message, handler).finally(() =>
          this.inFlight.delete(task),
        );
        this.inFlight.add(task);
      },
      { prefetch: this.options.prefetch, noAck: false },
    );
  }

  async stop(): Promise<void> {
    if (!this.channel) return;
    await this.channel.cancelAll();
    await Promise.allSettled(this.inFlight);
    await this.channel.close();
  }

  private async handle(
    channel: ChannelWrapper,
    message: ConsumeMessage,
    handler: MessageHandler,
  ): Promise<void> {
    const retries = retryCount(message.properties.headers);
    try {
      await handler(decodeEvent(message.content));
      channel.ack(message);
    } catch (error) {
      const permanent = error instanceof PermanentError || isDecodeError(error);
      const retry = !permanent && retries < this.options.retryDelaysMs.length;
      const target = retry
        ? retryQueue(this.subscription.queue, retries + 1)
        : deadLetterQueue(this.subscription.queue);
      this.options.onError?.(error, { messageId: message.properties.messageId, retries, target });
      await this.forward(channel, message, target, retry ? retries + 1 : retries, error, retry);
    }
  }

  /** Republishes the message to `target` and acks the original only once the broker confirms. */
  private async forward(
    channel: ChannelWrapper,
    message: ConsumeMessage,
    target: string,
    retries: number,
    error: unknown,
    isRetry: boolean,
  ): Promise<void> {
    // Delay for retry number N is retryDelaysMs[N - 1].
    const delay = this.options.retryDelaysMs[retries - 1] ?? 0;
    try {
      await channel.sendToQueue(target, message.content, {
        ...message.properties,
        persistent: true,
        headers: {
          ...message.properties.headers,
          [RETRY_COUNT_HEADER]: retries,
          [ERROR_HEADER]: error instanceof Error ? error.message : String(error),
          [FAILED_AT_HEADER]: new Date().toISOString(),
        },
        ...(isRetry ? { expiration: String(withJitter(delay, this.options.jitterRatio)) } : {}),
      });
      channel.ack(message);
    } catch (forwardError) {
      // Could not forward (broker trouble): put it back so it is not lost.
      this.options.onError?.(forwardError, { messageId: message.properties.messageId, target });
      channel.nack(message, false, true);
    }
  }
}

function isDecodeError(error: unknown): boolean {
  return error instanceof SyntaxError || (error instanceof Error && error.name === 'ZodError');
}

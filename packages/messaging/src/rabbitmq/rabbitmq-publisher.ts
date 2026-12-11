import type { AmqpConnectionManager, ChannelWrapper } from 'amqp-connection-manager';
import type { ConfirmChannel } from 'amqplib';
import { CLOUD_EVENT_CONTENT_TYPE, encodeEvent, type CloudEvent } from '../cloud-event.js';
import type { MessagePublisher } from '../ports.js';
import { assertTopology, EVENTS_EXCHANGE } from './topology.js';

export interface PublisherOptions {
  /** Fail a publish that is not confirmed in time (e.g. the broker is down). */
  readonly publishTimeoutMs: number;
}

/** Publishes CloudEvents to the events exchange with publisher confirms. */
export class RabbitMqPublisher implements MessagePublisher {
  private readonly channel: ChannelWrapper;

  constructor(connection: AmqpConnectionManager, options: PublisherOptions) {
    this.channel = connection.createChannel({
      confirm: true,
      publishTimeout: options.publishTimeoutMs,
      setup: (channel: ConfirmChannel) => assertTopology(channel),
    });
  }

  async publish(events: readonly CloudEvent[]): Promise<void> {
    await Promise.all(
      events.map((event) =>
        this.channel.publish(EVENTS_EXCHANGE, event.type, encodeEvent(event), {
          persistent: true,
          contentType: CLOUD_EVENT_CONTENT_TYPE,
          messageId: event.id,
          type: event.type,
          timestamp: Math.floor(Date.parse(event.time) / 1000),
        }),
      ),
    );
  }

  close(): Promise<void> {
    return this.channel.close();
  }
}

// Broker port. RabbitMQ (amqplib) and SQS (@aws-sdk/client-sqs) adapters implement it in Phase 2.

export interface Message {
  readonly id: string;
  readonly type: string;
  readonly payload: unknown;
  readonly headers: Readonly<Record<string, string>>;
}

export interface MessagePublisher {
  publish(destination: string, message: Message): Promise<void>;
}

export type MessageHandler = (message: Message) => Promise<void>;

export interface MessageConsumer {
  consume(source: string, handler: MessageHandler): Promise<void>;
}

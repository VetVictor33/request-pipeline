import { createPool } from '@request-pipeline/database';
import { connectBroker, RabbitMqConsumer, WORKER_SUBSCRIPTION } from '@request-pipeline/messaging';
import { pino } from 'pino';
import { eventHandler } from './adapters/inbound/messaging/event-handler.js';
import { PgRequestStatusStore } from './adapters/outbound/postgres/pg-request-status-store.js';
import { ProcessRequest } from './application/process-request.js';
import { loadConfig } from './config.js';

const config = loadConfig();
const logger = pino({ name: 'worker', level: config.LOG_LEVEL });
const pool = createPool(
  config.DATABASE_URL,
  (error) => {
    logger.warn({ err: error }, 'idle database connection failed');
  },
  { max: config.WORKER_PREFETCH },
);
const broker = connectBroker(config.RABBITMQ_URL);
broker.on('disconnect', ({ err }) => {
  logger.warn({ err }, 'broker disconnected');
});

const consumer = new RabbitMqConsumer(broker, WORKER_SUBSCRIPTION, {
  prefetch: config.WORKER_PREFETCH,
  retryDelaysMs: config.WORKER_RETRY_DELAYS_MS,
  jitterRatio: config.WORKER_RETRY_JITTER,
  onError: (error, context) => {
    logger.warn({ err: error, ...context }, 'message failed');
  },
});
await consumer.start(eventHandler(new ProcessRequest(new PgRequestStatusStore(pool))));
logger.info(
  { queue: WORKER_SUBSCRIPTION.queue, prefetch: config.WORKER_PREFETCH },
  'worker started',
);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    logger.info({ signal }, 'shutting down');
    // Stop taking messages, let in-flight ones finish (and ack), then close connections.
    consumer
      .stop()
      .then(() => broker.close())
      .then(() => pool.end())
      .then(
        () => process.exit(0),
        (error: unknown) => {
          logger.error({ err: error }, 'shutdown failed');
          process.exit(1);
        },
      );
  });
}

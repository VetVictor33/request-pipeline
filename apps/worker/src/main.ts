import { createPool } from '@request-pipeline/database';
import {
  connectBroker,
  PAYOUT_RESERVED_SUBSCRIPTION,
  RabbitMqConsumer,
  REQUEST_RECEIVED_SUBSCRIPTION,
  type Subscription,
} from '@request-pipeline/messaging';
import { pino } from 'pino';
import {
  payoutReservedHandler,
  requestReceivedHandler,
} from './adapters/inbound/messaging/event-handler.js';
import { HttpPayoutProvider } from './adapters/outbound/http/http-payout-provider.js';
import { PgPayoutStore } from './adapters/outbound/postgres/pg-payout-store.js';
import { ExecutePayout } from './application/execute-payout.js';
import { StartPayout } from './application/start-payout.js';
import { loadConfig } from './config.js';

const config = loadConfig();
const logger = pino({ name: 'worker', level: config.LOG_LEVEL });
const subscriptions = [REQUEST_RECEIVED_SUBSCRIPTION, PAYOUT_RESERVED_SUBSCRIPTION];
const pool = createPool(
  config.DATABASE_URL,
  (error) => {
    logger.warn({ err: error }, 'idle database connection failed');
  },
  // One connection per message in flight. Step 2 holds none while waiting on the provider.
  { max: config.WORKER_PREFETCH * subscriptions.length },
);
const broker = connectBroker(config.RABBITMQ_URL);
broker.on('disconnect', ({ err }) => {
  logger.warn({ err }, 'broker disconnected');
});

const store = new PgPayoutStore(pool);
const provider = new HttpPayoutProvider(
  config.PAYOUT_PROVIDER_URL,
  config.PAYOUT_PROVIDER_TIMEOUT_MS,
);

function consumer(subscription: Subscription): RabbitMqConsumer {
  return new RabbitMqConsumer(broker, subscription, {
    prefetch: config.WORKER_PREFETCH,
    retryDelaysMs: config.WORKER_RETRY_DELAYS_MS,
    jitterRatio: config.WORKER_RETRY_JITTER,
    onError: (error, context) => {
      logger.warn({ err: error, ...context }, 'message failed');
    },
  });
}

const reserve = consumer(REQUEST_RECEIVED_SUBSCRIPTION);
const execute = consumer(PAYOUT_RESERVED_SUBSCRIPTION);
await reserve.start(
  requestReceivedHandler(new StartPayout(store), (result, event) => {
    logger.info({ ...result, eventId: event.id, step: 'start-payout' }, 'message processed');
  }),
);
await execute.start(
  payoutReservedHandler(new ExecutePayout(store, provider), (result, event) => {
    logger.info({ ...result, eventId: event.id, step: 'execute-payout' }, 'message processed');
  }),
);
logger.info(
  { queues: subscriptions.map((s) => s.queue), prefetch: config.WORKER_PREFETCH },
  'worker started',
);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    logger.info({ signal }, 'shutting down');
    // Stop taking messages, let in-flight ones finish (and ack), then close connections.
    Promise.all([reserve.stop(), execute.stop()])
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

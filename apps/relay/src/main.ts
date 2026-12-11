import { setTimeout as sleep } from 'node:timers/promises';
import { createPool } from '@request-pipeline/database';
import { connectBroker, RabbitMqPublisher } from '@request-pipeline/messaging';
import { pino } from 'pino';
import { PgOutboxStore } from './adapters/outbound/postgres/pg-outbox-store.js';
import { RelayOutbox } from './application/relay-outbox.js';
import { loadConfig } from './config.js';

const ERROR_BACKOFF_MS = 1000;

const config = loadConfig();
const logger = pino({ name: 'relay', level: config.LOG_LEVEL });
const pool = createPool(
  config.DATABASE_URL,
  (error) => {
    logger.warn({ err: error }, 'idle database connection failed');
  },
  { max: 2 },
);
const broker = connectBroker(config.RABBITMQ_URL);
broker.on('disconnect', ({ err }) => {
  logger.warn({ err }, 'broker disconnected');
});
const publisher = new RabbitMqPublisher(broker, {
  publishTimeoutMs: config.RELAY_PUBLISH_TIMEOUT_MS,
});
const relay = new RelayOutbox(new PgOutboxStore(pool), publisher, config.RELAY_BATCH_SIZE);

const stopping = new AbortController();
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    logger.info({ signal }, 'shutting down');
    stopping.abort();
  });
}

logger.info('relay started');
while (!stopping.signal.aborted) {
  try {
    const published = await relay.relayBatch();
    if (published > 0) logger.debug({ published }, 'batch published');
    // A full batch means more may be waiting: loop again right away.
    if (published < config.RELAY_BATCH_SIZE) {
      await sleep(config.RELAY_POLL_INTERVAL_MS, undefined, { signal: stopping.signal }).catch(
        () => undefined,
      );
    }
  } catch (error) {
    logger.error({ err: error }, 'relay batch failed, retrying');
    await sleep(ERROR_BACKOFF_MS, undefined, { signal: stopping.signal }).catch(() => undefined);
  }
}

// The in-flight batch finished above; now release connections.
await publisher.close();
await broker.close();
await pool.end();
logger.info('relay stopped');

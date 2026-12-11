import { createPool } from '@request-pipeline/database';
import type { FastifyInstance } from 'fastify';
import { Redis } from 'ioredis';
import { buildHttpApp } from './adapters/inbound/http/app.js';
import { PgClientRepository } from './adapters/outbound/postgres/pg-client-repository.js';
import { PgIngestionStore } from './adapters/outbound/postgres/pg-ingestion-store.js';
import { PgRequestReader } from './adapters/outbound/postgres/pg-request-reader.js';
import { PoolCapacityProbe } from './adapters/outbound/postgres/pool-capacity-probe.js';
import { JwtTokenService } from './adapters/outbound/security/jwt-token-service.js';
import { ScryptSecretHasher } from './adapters/outbound/security/scrypt-secret-hasher.js';
import { GetRequestStatus } from './application/get-request-status.js';
import { IssueToken } from './application/issue-token.js';
import { SubmitRequest } from './application/submit-request.js';
import type { Config } from './config.js';

const TOKEN_ISSUER = 'request-pipeline-api';

/** Wires adapters into use cases. Closing the returned app also closes its connections. */
export async function composeApi(config: Config): Promise<FastifyInstance> {
  const pool = createPool(config.DATABASE_URL, {
    max: config.DB_POOL_MAX,
    connectionTimeoutMillis: config.DB_CONNECTION_TIMEOUT_MS,
  });
  // Fail fast instead of queueing commands while Redis is unreachable; the rate limiter fails open.
  const redis = new Redis(config.REDIS_URL, {
    enableOfflineQueue: false,
    connectTimeout: 500,
    maxRetriesPerRequest: 1,
    commandTimeout: 500,
  });

  const tokens = new JwtTokenService({
    secret: config.JWT_SECRET,
    issuer: TOKEN_ISSUER,
    audience: TOKEN_ISSUER,
    ttlSeconds: config.TOKEN_TTL_SECONDS,
  });

  const app = await buildHttpApp(
    {
      submitRequest: new SubmitRequest(new PgIngestionStore(pool)),
      getRequestStatus: new GetRequestStatus(new PgRequestReader(pool)),
      issueToken: new IssueToken(new PgClientRepository(pool), new ScryptSecretHasher(), tokens),
      tokens,
      capacity: new PoolCapacityProbe(pool, config.DB_POOL_MAX_WAITING),
      rateLimitRedis: redis,
    },
    {
      logLevel: config.LOG_LEVEL,
      bodyLimitBytes: config.BODY_LIMIT_BYTES,
      rateLimit: { max: config.RATE_LIMIT_MAX, windowMs: config.RATE_LIMIT_WINDOW_MS },
      pressure: {
        maxEventLoopDelayMs: config.PRESSURE_MAX_EVENT_LOOP_DELAY_MS,
        maxEventLoopUtilization: config.PRESSURE_MAX_EVENT_LOOP_UTILIZATION,
      },
    },
  );
  redis.on('error', (error) => {
    app.log.warn({ err: error }, 'redis connection error');
  });
  app.addHook('onClose', async () => {
    redis.disconnect();
    await pool.end();
  });
  return app;
}

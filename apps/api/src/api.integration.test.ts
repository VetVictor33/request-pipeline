// End-to-end tests against real PostgreSQL and Redis containers (requires Docker).
import { createPool, migrate, type Pool } from '@request-pipeline/database';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer, type StartedRedisContainer } from '@testcontainers/redis';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgClientRepository } from './adapters/outbound/postgres/pg-client-repository.js';
import { PgIngestionStore } from './adapters/outbound/postgres/pg-ingestion-store.js';
import { ScryptSecretHasher } from './adapters/outbound/security/scrypt-secret-hasher.js';
import { RegisterClient, type ClientCredentials } from './application/register-client.js';
import { composeApi } from './compose.js';
import { loadConfig } from './config.js';

let postgres: StartedPostgreSqlContainer;
let redis: StartedRedisContainer;
let pool: Pool;
const apps: FastifyInstance[] = [];

async function startApi(env: Record<string, string> = {}): Promise<FastifyInstance> {
  const app = await composeApi(
    loadConfig({
      DATABASE_URL: postgres.getConnectionUri(),
      REDIS_URL: redis.getConnectionUrl(),
      JWT_SECRET: 'integration-test-secret-at-least-32-bytes',
      LOG_LEVEL: 'silent',
      ...env,
    }),
  );
  apps.push(app);
  return app;
}

async function registerClient(name: string): Promise<ClientCredentials> {
  return new RegisterClient(new PgClientRepository(pool), new ScryptSecretHasher()).execute(name);
}

async function accessToken(app: FastifyInstance, credentials: ClientCredentials): Promise<string> {
  const response = await app.inject({
    method: 'POST',
    url: '/oauth/token',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    payload: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: credentials.clientId,
      client_secret: credentials.clientSecret,
    }).toString(),
  });
  expect(response.statusCode).toBe(200);
  return response.json<{ access_token: string }>().access_token;
}

const payout = {
  accountId: '01900000-0000-7000-8000-00000000000a',
  amount: 100,
  currency: 'BRL',
  destination: 'pix:a',
};
const body = { type: 'payout', payload: payout, callbackUrl: 'https://e.com/h' };

function submit(app: FastifyInstance, token: string, key: string, payload: object = body) {
  return app.inject({
    method: 'POST',
    url: '/requests',
    headers: { authorization: `Bearer ${token}`, 'idempotency-key': key },
    payload,
  });
}

async function count(table: string, where: string, params: unknown[]): Promise<number> {
  const result = await pool.query<{ n: string }>(
    `SELECT count(*) AS n FROM ${table} WHERE ${where}`,
    params,
  );
  return Number(result.rows[0]?.n);
}

beforeAll(async () => {
  [postgres, redis] = await Promise.all([
    new PostgreSqlContainer('postgres:18-alpine').start(),
    new RedisContainer('redis:8.12-alpine').start(),
  ]);
  await migrate(postgres.getConnectionUri());
  pool = createPool(postgres.getConnectionUri(), () => undefined);
}, 180_000);

afterAll(async () => {
  await Promise.all(apps.map((app) => app.close()));
  await pool.end();
  await Promise.all([postgres.stop(), redis.stop()]);
});

describe('ingestion API', () => {
  it('stores the request, its outbox event and the idempotency key together', async () => {
    const app = await startApi();
    const token = await accessToken(app, await registerClient('store'));

    const response = await submit(app, token, 'store-1');
    expect(response.statusCode).toBe(202);
    const { requestId } = response.json<{ requestId: string }>();

    expect(await count('requests', 'id = $1', [requestId])).toBe(1);
    expect(await count('outbox_events', 'aggregate_id = $1', [requestId])).toBe(1);
    expect(await count('idempotency_keys', "response_body->>'requestId' = $1", [requestId])).toBe(
      1,
    );

    const status = await app.inject({
      url: `/requests/${requestId}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(status.json()).toMatchObject({ requestId, status: 'received', type: 'payout' });
  });

  it('processes concurrent retries of the same key exactly once', async () => {
    const app = await startApi();
    const credentials = await registerClient('concurrency');
    const token = await accessToken(app, credentials);

    const responses = await Promise.all(
      Array.from({ length: 20 }, () => submit(app, token, 'same-key')),
    );

    expect(responses.map((r) => r.statusCode)).toEqual(Array(20).fill(202));
    const ids = new Set(responses.map((r) => r.json<{ requestId: string }>().requestId));
    expect(ids.size).toBe(1);
    expect(await count('requests', 'client_id = $1', [credentials.clientId])).toBe(1);
    const [requestId] = ids;
    expect(await count('outbox_events', 'aggregate_id = $1', [requestId])).toBe(1);
  });

  it('rejects a reused key with a different body', async () => {
    const app = await startApi();
    const token = await accessToken(app, await registerClient('reuse'));

    expect((await submit(app, token, 'reuse-1')).statusCode).toBe(202);
    expect(
      (await submit(app, token, 'reuse-1', { ...body, payload: { ...payout, amount: 1 } }))
        .statusCode,
    ).toBe(422);
  });

  it("does not show a client another client's request", async () => {
    const app = await startApi();
    const ownerToken = await accessToken(app, await registerClient('owner'));
    const otherToken = await accessToken(app, await registerClient('other'));
    const { requestId } = (await submit(app, ownerToken, 'owned')).json<{ requestId: string }>();

    const response = await app.inject({
      url: `/requests/${requestId}`,
      headers: { authorization: `Bearer ${otherToken}` },
    });
    expect(response.statusCode).toBe(404);
  });

  it('rolls back every write when the transaction fails', async () => {
    const credentials = await registerClient('rollback');
    const store = new PgIngestionStore(pool);
    const requestId = '01900000-0000-7000-8000-000000000001';

    await expect(
      store.inTransaction(async (tx) => {
        await tx.insertRequest({
          id: requestId,
          clientId: credentials.clientId,
          type: 't',
          payload: {},
          callbackUrl: 'https://e.com',
        });
        throw new Error('fail after the first write');
      }),
    ).rejects.toThrow('fail after the first write');
    expect(await count('requests', 'id = $1', [requestId])).toBe(0);
  });

  it('rate limits each client with counters in Redis', async () => {
    const app = await startApi({ RATE_LIMIT_MAX: '2', RATE_LIMIT_WINDOW_MS: '60000' });
    const token = await accessToken(app, await registerClient('limited'));

    const statuses = [];
    for (const key of ['r1', 'r2', 'r3']) {
      statuses.push((await submit(app, token, key)).statusCode);
    }
    expect(statuses).toEqual([202, 202, 429]);
    const limited = await submit(app, token, 'r4');
    expect(Number(limited.headers['retry-after'])).toBeGreaterThanOrEqual(1);
  });

  it('sheds load with 503 when the outbox backlog is too large', async () => {
    const app = await startApi({ OUTBOX_MAX_BACKLOG: '1', OUTBOX_BACKLOG_SAMPLE_MS: '50' });
    const token = await accessToken(app, await registerClient('backlog'));
    // Earlier tests left unpublished events (no relay runs here), so the backlog is over 1.
    await expect
      .poll(async () => (await submit(app, token, 'backlog-1')).statusCode, { timeout: 2000 })
      .toBe(503);
  });
});

// The whole pipeline, black box: real containers, every service as its own process, plain HTTP.
// Requires Docker and a prior `npm run build`.
import { createPool, migrate, type Pool } from '@request-pipeline/database';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { RabbitMQContainer, type StartedRabbitMQContainer } from '@testcontainers/rabbitmq';
import { RedisContainer, type StartedRedisContainer } from '@testcontainers/redis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freePort, runOnce, startService, waitFor, type RunningService } from './services.js';

let postgres: StartedPostgreSqlContainer;
let redis: StartedRedisContainer;
let rabbit: StartedRabbitMQContainer;
let env: Record<string, string>;
let baseUrl: string;
let token: string;
let accountId: string;
let pool: Pool;
const services = new Map<string, RunningService>();

async function start(name: string): Promise<RunningService> {
  const service = startService(name, env);
  services.set(name, service);
  await waitFor(() => /started|listening/.test(service.output()), `${name} to start`);
  return service;
}

async function submit(key: string, payout: object = {}): Promise<string> {
  const response = await fetch(`${baseUrl}/requests`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'idempotency-key': key,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      type: 'payout',
      payload: { accountId, amount: 100, currency: 'BRL', destination: 'pix:ana', ...payout },
      callbackUrl: 'https://e.com/h',
    }),
  });
  expect(response.status).toBe(202);
  return ((await response.json()) as { requestId: string }).requestId;
}

interface Status {
  status: string;
  failureReason?: string;
}

async function details(requestId: string): Promise<Status> {
  const response = await fetch(`${baseUrl}/requests/${requestId}`, {
    headers: { authorization: `Bearer ${token}` },
  });
  const { status, failureReason } = (await response.json()) as Status;
  return { status, ...(failureReason && { failureReason }) };
}

const status = async (requestId: string) => (await details(requestId)).status;

async function account(): Promise<{ balance: number; reserved: number }> {
  const { rows } = await pool.query<{ balance: string; reserved: string }>(
    'SELECT balance, reserved FROM accounts WHERE id = $1',
    [accountId],
  );
  return { balance: Number(rows[0]?.balance), reserved: Number(rows[0]?.reserved) };
}

beforeAll(async () => {
  [postgres, redis, rabbit] = await Promise.all([
    new PostgreSqlContainer('postgres:18-alpine').start(),
    new RedisContainer('redis:8.12-alpine').start(),
    new RabbitMQContainer('rabbitmq:4.4-management-alpine').start(),
  ]);
  await migrate(postgres.getConnectionUri());
  pool = createPool(postgres.getConnectionUri(), () => undefined);
  const [port, providerPort] = await Promise.all([freePort(), freePort()]);
  baseUrl = `http://127.0.0.1:${String(port)}`;
  env = {
    DATABASE_URL: postgres.getConnectionUri(),
    REDIS_URL: redis.getConnectionUrl(),
    RABBITMQ_URL: rabbit.getAmqpUrl(),
    JWT_SECRET: 'e2e-test-secret-at-least-32-bytes-long',
    API_PORT: String(port),
    HOST: '127.0.0.1',
    PAYOUT_PROVIDER_PORT: String(providerPort),
    PAYOUT_PROVIDER_URL: `http://127.0.0.1:${String(providerPort)}`,
  };

  const credentials = JSON.parse(await runOnce('api', 'cli/create-client.js', ['e2e'], env)) as {
    clientId: string;
    clientSecret: string;
  };
  const account = JSON.parse(
    await runOnce('worker', 'cli/create-account.js', [credentials.clientId, 'BRL', '1000'], env),
  ) as { accountId: string };
  accountId = account.accountId;
  await Promise.all([start('api'), start('relay'), start('worker'), start('payout-provider')]);

  const response = await fetch(`${baseUrl}/oauth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: credentials.clientId,
      client_secret: credentials.clientSecret,
    }),
  });
  token = ((await response.json()) as { access_token: string }).access_token;
}, 240_000);

afterAll(async () => {
  await Promise.all([...services.values()].map((service) => service.stop()));
  await pool.end();
  await Promise.all([postgres.stop(), redis.stop(), rabbit.stop()]);
});

describe('request pipeline', () => {
  it('pays out: API, relay, broker, worker and provider, then debits the account', async () => {
    const before = await account();
    const requestId = await submit('happy-path');
    await expect.poll(() => status(requestId), { timeout: 15_000 }).toBe('completed');
    expect(await account()).toEqual({ balance: before.balance - 100, reserved: 0 });
  });

  it('compensates a payout the provider rejects: failed, and the money stays', async () => {
    const before = await account();
    const requestId = await submit('rejected', { destination: 'pix:reject-me' });
    await expect
      .poll(() => details(requestId), { timeout: 15_000 })
      .toEqual({ status: 'failed', failureReason: 'rejected_by_provider' });
    expect(await account()).toEqual(before);
  });

  it('fails a payout above the available balance without calling the provider', async () => {
    const requestId = await submit('too-much', { amount: 1_000_000 });
    await expect
      .poll(() => details(requestId), { timeout: 15_000 })
      .toEqual({ status: 'failed', failureReason: 'insufficient_funds' });
  });

  it('keeps requests in the outbox while the relay is down and completes them after', async () => {
    await services.get('relay')?.stop('SIGKILL'); // crash, no graceful shutdown
    const ids = await Promise.all(['down-1', 'down-2', 'down-3'].map((key) => submit(key)));
    await new Promise((resolve) => setTimeout(resolve, 1000));
    expect(await Promise.all(ids.map(status))).toEqual(['received', 'received', 'received']);

    await start('relay');
    for (const id of ids) {
      await expect.poll(() => status(id), { timeout: 15_000 }).toBe('completed');
    }
  });
});

// The whole pipeline, black box: real containers, every service as its own process, plain HTTP.
// Requires Docker and a prior `npm run build`.
import { migrate } from '@request-pipeline/database';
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
const services = new Map<string, RunningService>();

async function start(name: string): Promise<RunningService> {
  const service = startService(name, env);
  services.set(name, service);
  await waitFor(() => /started|listening/.test(service.output()), `${name} to start`);
  return service;
}

async function submit(key: string): Promise<string> {
  const response = await fetch(`${baseUrl}/requests`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'idempotency-key': key,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ type: 'e2e.test', payload: { key }, callbackUrl: 'https://e.com/h' }),
  });
  expect(response.status).toBe(202);
  return ((await response.json()) as { requestId: string }).requestId;
}

async function status(requestId: string): Promise<string> {
  const response = await fetch(`${baseUrl}/requests/${requestId}`, {
    headers: { authorization: `Bearer ${token}` },
  });
  return ((await response.json()) as { status: string }).status;
}

beforeAll(async () => {
  [postgres, redis, rabbit] = await Promise.all([
    new PostgreSqlContainer('postgres:18-alpine').start(),
    new RedisContainer('redis:8.12-alpine').start(),
    new RabbitMQContainer('rabbitmq:4.4-management-alpine').start(),
  ]);
  await migrate(postgres.getConnectionUri());
  const port = await freePort();
  baseUrl = `http://127.0.0.1:${String(port)}`;
  env = {
    DATABASE_URL: postgres.getConnectionUri(),
    REDIS_URL: redis.getConnectionUrl(),
    RABBITMQ_URL: rabbit.getAmqpUrl(),
    JWT_SECRET: 'e2e-test-secret-at-least-32-bytes-long',
    API_PORT: String(port),
    HOST: '127.0.0.1',
  };

  const credentials = JSON.parse(await runOnce('api', 'cli/create-client.js', ['e2e'], env)) as {
    clientId: string;
    clientSecret: string;
  };
  await Promise.all([start('api'), start('relay'), start('worker')]);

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
  await Promise.all([postgres.stop(), redis.stop(), rabbit.stop()]);
});

describe('request pipeline', () => {
  it('takes a request from the API to completed through relay, broker and worker', async () => {
    const requestId = await submit('happy-path');
    await expect.poll(() => status(requestId), { timeout: 15_000 }).toBe('completed');
  });

  it('keeps requests in the outbox while the relay is down and completes them after', async () => {
    await services.get('relay')?.stop('SIGKILL'); // crash, no graceful shutdown
    const ids = await Promise.all(['down-1', 'down-2', 'down-3'].map(submit));
    await new Promise((resolve) => setTimeout(resolve, 1000));
    expect(await Promise.all(ids.map(status))).toEqual(['received', 'received', 'received']);

    await start('relay');
    for (const id of ids) {
      await expect.poll(() => status(id), { timeout: 15_000 }).toBe('completed');
    }
  });
});

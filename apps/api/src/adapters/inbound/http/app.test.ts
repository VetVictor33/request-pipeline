import type { FastifyInstance } from 'fastify';
import { Redis } from 'ioredis';
import { afterEach, describe, expect, it } from 'vitest';
import { DependencyUnavailableError } from '../../../application/errors.js';
import { GetRequestStatus } from '../../../application/get-request-status.js';
import { IssueToken } from '../../../application/issue-token.js';
import type {
  CapacityProbe,
  Client,
  ClientRepository,
  SecretHasher,
  TokenService,
} from '../../../application/ports.js';
import { SubmitRequest } from '../../../application/submit-request.js';
import { InMemoryIngestionStore } from '../../../application/testing/in-memory-ingestion-store.js';
import { buildHttpApp } from './app.js';

const client: Client = { id: 'client-a', name: 'A', secretHash: 'hash:secret-a' };

const hasher: SecretHasher = {
  hash: (secret) => Promise.resolve(`hash:${secret}`),
  verify: (secret, hash) => Promise.resolve(hash === `hash:${secret}`),
};
const clients: ClientRepository = {
  findById: (id) => Promise.resolve(id === client.id ? client : undefined),
  insert: () => Promise.resolve(),
};
const tokens: TokenService = {
  issue: (clientId) => Promise.resolve({ value: `token-${clientId}`, expiresInSeconds: 60 }),
  verify: (token) => Promise.resolve(token.startsWith('token-') ? token.slice(6) : undefined),
};

interface Overrides {
  capacity?: CapacityProbe;
  ingestionCapacity?: CapacityProbe;
  store?: InMemoryIngestionStore;
  rateLimitRedis?: Redis;
  rateLimitMax?: number;
  maxEventLoopDelayMs?: number;
}

let app: FastifyInstance | undefined;

async function build(overrides: Overrides = {}): Promise<FastifyInstance> {
  const store = overrides.store ?? new InMemoryIngestionStore();
  app = await buildHttpApp(
    {
      submitRequest: new SubmitRequest(store),
      getRequestStatus: new GetRequestStatus(store),
      issueToken: new IssueToken(clients, hasher, tokens),
      tokens,
      capacity: overrides.capacity ?? { isOverloaded: () => false },
      ingestionCapacity: overrides.ingestionCapacity ?? { isOverloaded: () => false },
      ...(overrides.rateLimitRedis ? { rateLimitRedis: overrides.rateLimitRedis } : {}),
    },
    {
      logLevel: 'silent',
      bodyLimitBytes: 1024,
      rateLimit: { max: overrides.rateLimitMax ?? 100, windowMs: 60_000 },
      pressure: {
        maxEventLoopDelayMs: overrides.maxEventLoopDelayMs ?? 0,
        maxEventLoopUtilization: 0,
      },
    },
  );
  return app;
}

afterEach(async () => {
  await app?.close();
});

const payout = {
  accountId: '01900000-0000-7000-8000-00000000000a',
  amount: 1,
  currency: 'BRL',
  destination: 'pix:a',
};

const submit = (instance: FastifyInstance, headers: Record<string, string> = {}) =>
  instance.inject({
    method: 'POST',
    url: '/requests',
    headers: { authorization: 'Bearer token-client-a', 'idempotency-key': 'k1', ...headers },
    payload: { type: 'payout', payload: payout, callbackUrl: 'https://e.com/h' },
  });

describe('POST /oauth/token', () => {
  const token = (
    instance: FastifyInstance,
    payload: string,
    headers: Record<string, string> = {},
  ) =>
    instance.inject({
      method: 'POST',
      url: '/oauth/token',
      headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
      payload,
    });

  it('issues a token for valid Basic credentials', async () => {
    const response = await token(await build(), 'grant_type=client_credentials', {
      authorization: `Basic ${Buffer.from('client-a:secret-a').toString('base64')}`,
    });
    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.json()).toEqual({
      access_token: 'token-client-a',
      token_type: 'Bearer',
      expires_in: 60,
    });
  });

  it('accepts credentials in the body', async () => {
    const response = await token(
      await build(),
      'grant_type=client_credentials&client_id=client-a&client_secret=secret-a',
    );
    expect(response.statusCode).toBe(200);
  });

  it('rejects a wrong secret with invalid_client', async () => {
    const response = await token(
      await build(),
      'grant_type=client_credentials&client_id=client-a&client_secret=nope',
    );
    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ error: 'invalid_client' });
  });

  it('rejects other grant types', async () => {
    const response = await token(await build(), 'grant_type=password');
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: 'unsupported_grant_type' });
  });
});

describe('protected routes', () => {
  it('require a valid bearer token', async () => {
    const response = await submit(await build(), { authorization: 'Bearer forged' });
    expect(response.statusCode).toBe(401);
    expect(response.headers['www-authenticate']).toContain('Bearer');
    expect(response.headers['content-type']).toContain('application/problem+json');
  });

  it('return 429 with Retry-After once a client is over its limit', async () => {
    const instance = await build({ rateLimitMax: 2 });
    const statuses = [];
    for (const key of ['a', 'b', 'c']) {
      statuses.push((await submit(instance, { 'idempotency-key': key })).statusCode);
    }
    expect(statuses).toEqual([202, 202, 429]);

    const limited = await submit(instance, { 'idempotency-key': 'd' });
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    expect(limited.headers['content-type']).toContain('application/problem+json');
  });

  it('limit each client separately', async () => {
    const instance = await build({ rateLimitMax: 1 });
    expect((await submit(instance)).statusCode).toBe(202);
    expect((await submit(instance, { authorization: 'Bearer token-client-b' })).statusCode).toBe(
      202,
    );
  });

  it('let requests through when the rate limit store is down', async () => {
    const unreachable = new Redis({
      port: 1,
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 0,
    });
    const instance = await build({ rateLimitRedis: unreachable, rateLimitMax: 1 });
    expect((await submit(instance, { 'idempotency-key': 'x' })).statusCode).toBe(202);
    expect((await submit(instance, { 'idempotency-key': 'y' })).statusCode).toBe(202);
    unreachable.disconnect();
  });
});

describe('backpressure', () => {
  it('returns 503 with Retry-After when overloaded', async () => {
    const response = await submit(await build({ capacity: { isOverloaded: () => true } }));
    expect(response.statusCode).toBe(503);
    expect(response.headers['retry-after']).toBe('1');
  });

  it('returns 503 when the event loop is lagging, but keeps /health up', async () => {
    const instance = await build({ maxEventLoopDelayMs: 1 });
    const blockUntil = Date.now() + 1100; // longer than the 1 s sampling interval
    while (Date.now() < blockUntil) {
      // Busy-wait to block the event loop.
    }
    await new Promise((resolve) => setTimeout(resolve, 50));

    const response = await submit(instance);
    expect(response.statusCode).toBe(503);
    expect(response.headers['retry-after']).toBe('1');
    expect((await instance.inject({ url: '/health' })).statusCode).toBe(200);
  });

  it('refuses only new submissions when the pipeline is backed up', async () => {
    const store = new InMemoryIngestionStore();
    const instance = await build({ store });
    const { requestId } = (await submit(instance)).json<{ requestId: string }>();
    await instance.close();

    const backedUp = await build({ store, ingestionCapacity: { isOverloaded: () => true } });
    const refused = await submit(backedUp, { 'idempotency-key': 'k2' });
    expect(refused.statusCode).toBe(503);
    expect(refused.headers['retry-after']).toBe('1');
    const status = await backedUp.inject({
      url: `/requests/${requestId}`,
      headers: { authorization: 'Bearer token-client-a' },
    });
    expect(status.statusCode).toBe(200);
  });

  it('returns 503 when a dependency is unavailable', async () => {
    const store = new InMemoryIngestionStore();
    store.inTransaction = () => Promise.reject(new DependencyUnavailableError('database'));
    const response = await submit(await build({ store }));
    expect(response.statusCode).toBe(503);
    expect(response.headers['retry-after']).toBe('5');
  });
});

describe('POST /requests', () => {
  it('accepts a request with 202 and a Location header', async () => {
    const response = await submit(await build());
    expect(response.statusCode).toBe(202);
    const body = response.json<{ requestId: string; status: string }>();
    expect(body.status).toBe('received');
    expect(response.headers.location).toBe(`/requests/${body.requestId}`);
  });

  it('marks replayed responses', async () => {
    const instance = await build();
    const first = await submit(instance);
    const second = await submit(instance);
    expect(second.statusCode).toBe(202);
    expect(second.headers['idempotent-replayed']).toBe('true');
    expect(second.json()).toEqual(first.json());
  });

  it('requires an Idempotency-Key header', async () => {
    const instance = await build();
    const response = await instance.inject({
      method: 'POST',
      url: '/requests',
      headers: { authorization: 'Bearer token-client-a' },
      payload: { type: 'payout', payload: payout, callbackUrl: 'https://e.com' },
    });
    expect(response.statusCode).toBe(400);
  });

  it.each([
    ['an unknown type', { type: 'refund', payload: payout, callbackUrl: 'https://e.com' }],
    [
      'an invalid payout',
      { type: 'payout', payload: { ...payout, amount: 0 }, callbackUrl: 'https://e.com' },
    ],
    [
      'a lowercase currency',
      { type: 'payout', payload: { ...payout, currency: 'brl' }, callbackUrl: 'https://e.com' },
    ],
  ])('rejects %s with 400 before storing anything', async (_case, body) => {
    const store = new InMemoryIngestionStore();
    const instance = await build({ store });
    const response = await instance.inject({
      method: 'POST',
      url: '/requests',
      headers: { authorization: 'Bearer token-client-a', 'idempotency-key': 'k1' },
      payload: body,
    });
    expect(response.statusCode).toBe(400);
    expect(store.requests.size).toBe(0);
  });

  it('rejects bodies over the size limit with 413', async () => {
    const instance = await build();
    const response = await instance.inject({
      method: 'POST',
      url: '/requests',
      headers: { authorization: 'Bearer token-client-a', 'idempotency-key': 'big' },
      payload: {
        type: 'payout',
        payload: { ...payout, destination: 'x'.repeat(2048) },
        callbackUrl: 'https://e.com',
      },
    });
    expect(response.statusCode).toBe(413);
  });
});

describe('GET /requests/:id', () => {
  it('hides requests of other clients', async () => {
    const store = new InMemoryIngestionStore();
    const instance = await build({ store });
    const { requestId } = (await submit(instance)).json<{ requestId: string }>();

    const own = await instance.inject({
      url: `/requests/${requestId}`,
      headers: { authorization: 'Bearer token-client-a' },
    });
    const other = await instance.inject({
      url: `/requests/${requestId}`,
      headers: { authorization: 'Bearer token-client-b' },
    });
    expect(own.statusCode).toBe(200);
    expect(own.json()).toMatchObject({ requestId, status: 'received' });
    expect(other.statusCode).toBe(404);
  });

  it('explains why a request failed', async () => {
    const store = new InMemoryIngestionStore();
    const instance = await build({ store });
    const { requestId } = (await submit(instance)).json<{ requestId: string }>();
    const stored = store.requests.get(requestId);
    if (!stored) throw new Error('request not stored');
    store.requests.set(requestId, {
      ...stored,
      status: 'failed',
      failureReason: 'insufficient_funds',
    });

    const response = await instance.inject({
      url: `/requests/${requestId}`,
      headers: { authorization: 'Bearer token-client-a' },
    });
    expect(response.json()).toMatchObject({
      status: 'failed',
      failureReason: 'insufficient_funds',
    });
  });
});

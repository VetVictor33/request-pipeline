import { describe, expect, it } from 'vitest';
import { buildProviderApp, type ProviderOptions } from './app.js';

const order = { amount: 500, currency: 'BRL', destination: 'pix:ana@example.com' };

function provider(options: Partial<ProviderOptions> = {}) {
  return buildProviderApp({ logLevel: 'silent', failureRate: 0, latencyMs: 0, ...options });
}

function pay(app: ReturnType<typeof provider>, key: string | undefined, body: object = order) {
  return app.inject({
    method: 'POST',
    url: '/payouts',
    headers: key === undefined ? {} : { 'idempotency-key': key },
    payload: body,
  });
}

describe('payout provider simulator', () => {
  it('accepts a payout and returns a reference', async () => {
    const response = await pay(provider(), 'k1');
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ status: 'accepted', reference: /^po_/ });
  });

  it('rejects destinations marked for rejection', async () => {
    const response = await pay(provider(), 'k1', { ...order, destination: 'pix:reject@x.com' });
    expect(response.json()).toEqual({ status: 'rejected', reason: 'destination_blocked' });
  });

  it('returns the first decision again for the same idempotency key', async () => {
    const app = provider();
    const first = (await pay(app, 'k1')).json<{ reference: string }>();
    expect((await pay(app, 'k1')).json()).toEqual(first);
    expect((await pay(app, 'k2')).json<{ reference: string }>().reference).not.toBe(
      first.reference,
    );
  });

  it('refuses a key reused with a different order', async () => {
    const app = provider();
    await pay(app, 'k1');
    expect((await pay(app, 'k1', { ...order, amount: 1 })).statusCode).toBe(422);
  });

  it('requires an idempotency key and a valid order', async () => {
    expect((await pay(provider(), undefined)).statusCode).toBe(400);
    expect((await pay(provider(), 'k1', { ...order, amount: -1 })).statusCode).toBe(400);
  });

  it('can fail after deciding, and keeps the decision for the retry', async () => {
    let fail = true;
    const app = provider({ failureRate: 0.5, random: () => (fail ? 0 : 1) });
    expect((await pay(app, 'k1')).statusCode).toBe(503);
    fail = false;
    expect((await pay(app, 'k1')).json()).toMatchObject({ status: 'accepted' });
  });
});

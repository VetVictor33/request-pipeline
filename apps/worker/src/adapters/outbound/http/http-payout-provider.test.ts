import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { InvalidPayoutOrderError } from '../../../application/errors.js';
import { HttpPayoutProvider } from './http-payout-provider.js';

const order = { idempotencyKey: 'k1', amount: 500, currency: 'BRL', destination: 'pix:a' };
let server: Server | undefined;

/** Starts a stub provider that answers every call with `status` and `body` after `delayMs`. */
async function stub(status: number, body: unknown, delayMs = 0) {
  const received: { key: string | undefined; body: unknown }[] = [];
  server = createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk: Buffer) => (raw += chunk.toString()));
    req.on('end', () => {
      received.push({ key: req.headers['idempotency-key'] as string, body: JSON.parse(raw) });
      setTimeout(() => {
        res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
      }, delayMs);
    });
  });
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${String(port)}`, received };
}

afterEach(async () => {
  server?.closeAllConnections();
  await new Promise((resolve) => server?.close(resolve));
});

describe('HttpPayoutProvider', () => {
  it('sends the order with its idempotency key and maps an acceptance', async () => {
    const { url, received } = await stub(200, { status: 'accepted', reference: 'po_1' });
    expect(await new HttpPayoutProvider(url, 1000).send(order)).toEqual({
      accepted: true,
      reference: 'po_1',
    });
    expect(received).toEqual([
      { key: 'k1', body: { amount: 500, currency: 'BRL', destination: 'pix:a' } },
    ]);
  });

  it('maps a rejection', async () => {
    const { url } = await stub(200, { status: 'rejected', reason: 'destination_blocked' });
    expect(await new HttpPayoutProvider(url, 1000).send(order)).toEqual({
      accepted: false,
      reason: 'destination_blocked',
    });
  });

  it('fails permanently when the provider refuses the order itself', async () => {
    const { url } = await stub(422, { error: 'key reused' });
    await expect(new HttpPayoutProvider(url, 1000).send(order)).rejects.toBeInstanceOf(
      InvalidPayoutOrderError,
    );
  });

  it.each([503, 429])('fails retryably on %i', async (status) => {
    const { url } = await stub(status, {});
    const failure = new HttpPayoutProvider(url, 1000).send(order);
    await expect(failure).rejects.toThrow(`answered ${String(status)}`);
    await expect(failure).rejects.not.toBeInstanceOf(InvalidPayoutOrderError);
  });

  it('fails retryably when the provider does not answer in time', async () => {
    const { url } = await stub(200, { status: 'accepted', reference: 'po_1' }, 500);
    await expect(new HttpPayoutProvider(url, 50).send(order)).rejects.toThrow(/timeout|abort/i);
  });
});

import { describe, expect, it } from 'vitest';
import { ConcurrentUpdateError, NotFoundError } from './errors.js';
import { ExecutePayout } from './execute-payout.js';
import type { PayoutOrder, PayoutOutcome, PayoutProvider } from './ports.js';
import { StartPayout } from './start-payout.js';
import { InMemoryPayoutStore } from './testing/in-memory-payout-store.js';

const requestId = '01900000-0000-7000-8000-000000000001';
const accountId = '01900000-0000-7000-8000-00000000000a';

function storeWith(payload: object, type = 'payout', reserved = 0): InMemoryPayoutStore {
  const store = new InMemoryPayoutStore();
  store.state.accounts.set(accountId, {
    id: accountId,
    clientId: 'client-a',
    currency: 'BRL',
    balance: 1000,
    reserved,
  });
  store.state.requests.set(requestId, {
    id: requestId,
    clientId: 'client-a',
    type,
    payload,
    status: 'received',
  });
  return store;
}

const payout = { accountId, amount: 400, currency: 'BRL', destination: 'pix:ana@example.com' };

class FakeProvider implements PayoutProvider {
  readonly orders: PayoutOrder[] = [];
  constructor(private readonly outcome: PayoutOutcome) {}

  send(order: PayoutOrder): Promise<PayoutOutcome> {
    this.orders.push(order);
    return Promise.resolve(this.outcome);
  }
}

const accepted = new FakeProvider({ accepted: true, reference: 'po_1' });

describe('StartPayout (saga step 1)', () => {
  it('holds the funds, records the payout and emits payout.reserved.v1', async () => {
    const store = storeWith(payout);
    expect(await new StartPayout(store).execute({ messageId: 'm1', requestId })).toEqual({
      outcome: 'reserved',
    });
    expect(store.state.accounts.get(accountId)).toMatchObject({ balance: 1000, reserved: 400 });
    expect(store.state.payouts.get(requestId)).toMatchObject({ state: 'reserved', version: 1 });
    expect(store.state.requests.get(requestId)?.status).toBe('processing');
    const [event] = store.state.outbox;
    expect(store.state.outbox).toHaveLength(1);
    expect(event).toMatchObject({ type: 'payout.reserved.v1', requestId });
    expect(typeof event?.id).toBe('string');
  });

  it('skips a message it already processed (inbox)', async () => {
    const store = storeWith(payout);
    const step = new StartPayout(store);
    await step.execute({ messageId: 'm1', requestId });
    expect(await step.execute({ messageId: 'm1', requestId })).toEqual({ outcome: 'duplicate' });
    expect(store.state.accounts.get(accountId)?.reserved).toBe(400);
    expect(store.state.outbox).toHaveLength(1);
  });

  it.each([
    ['insufficient_funds', payout, 'payout'],
    ['currency_mismatch', { ...payout, currency: 'USD' }, 'payout'],
    ['account_not_found', { ...payout, accountId: requestId }, 'payout'],
    ['invalid_payload', { ...payout, amount: 'ten' }, 'payout'],
    ['unsupported_type', payout, 'refund'],
  ])('fails the request with %s and holds nothing', async (reason, payload, type) => {
    // 700 of the 1000 already held by other payouts, so 400 does not fit.
    const store = storeWith(payload, type, reason === 'insufficient_funds' ? 700 : 0);
    expect(await new StartPayout(store).execute({ messageId: 'm1', requestId })).toEqual({
      outcome: 'failed',
      reason,
    });
    expect(store.state.requests.get(requestId)).toMatchObject({
      status: 'failed',
      failureReason: reason,
    });
    expect(store.state.payouts.size).toBe(0);
    expect(store.state.outbox).toEqual([]);
  });

  it('rolls everything back when the request does not exist', async () => {
    const store = storeWith(payout);
    const missing = '01900000-0000-7000-8000-0000000000ff';
    await expect(
      new StartPayout(store).execute({ messageId: 'm1', requestId: missing }),
    ).rejects.toBeInstanceOf(NotFoundError);
    // Not even the inbox claim survived, so a replay after a fix processes it.
    expect(store.state.inbox.size).toBe(0);
  });
});

async function reserved(): Promise<InMemoryPayoutStore> {
  const store = storeWith(payout);
  await new StartPayout(store).execute({ messageId: 'm1', requestId });
  return store;
}

describe('ExecutePayout (saga step 2)', () => {
  it('captures the funds when the provider accepts', async () => {
    const store = await reserved();
    const provider = new FakeProvider({ accepted: true, reference: 'po_1' });
    expect(await new ExecutePayout(store, provider).execute(requestId)).toEqual({
      outcome: 'completed',
      reference: 'po_1',
    });
    expect(provider.orders).toEqual([
      { idempotencyKey: requestId, amount: 400, currency: 'BRL', destination: payout.destination },
    ]);
    expect(store.state.accounts.get(accountId)).toMatchObject({ balance: 600, reserved: 0 });
    expect(store.state.payouts.get(requestId)).toMatchObject({ state: 'completed', version: 2 });
    expect(store.state.requests.get(requestId)?.status).toBe('completed');
  });

  it('compensates (releases the hold) when the provider rejects', async () => {
    const store = await reserved();
    const provider = new FakeProvider({ accepted: false, reason: 'destination_blocked' });
    expect(await new ExecutePayout(store, provider).execute(requestId)).toEqual({
      outcome: 'compensated',
      reason: 'destination_blocked',
    });
    expect(store.state.accounts.get(accountId)).toMatchObject({ balance: 1000, reserved: 0 });
    expect(store.state.payouts.get(requestId)?.state).toBe('compensated');
    expect(store.state.requests.get(requestId)).toMatchObject({
      status: 'failed',
      failureReason: 'rejected_by_provider',
    });
  });

  it('does not call the provider again once settled', async () => {
    const store = await reserved();
    await new ExecutePayout(store, accepted).execute(requestId);
    const again = new FakeProvider({ accepted: true, reference: 'po_2' });
    expect(await new ExecutePayout(store, again).execute(requestId)).toEqual({
      outcome: 'already-settled',
      state: 'completed',
    });
    expect(again.orders).toEqual([]);
  });

  it('writes nothing when the payout changed after it was read (optimistic lock)', async () => {
    const store = await reserved();
    // Another delivery settles the payout while this one waits on the provider.
    const racing: PayoutProvider = {
      send: async () => {
        await new ExecutePayout(store, accepted).execute(requestId);
        return { accepted: true, reference: 'po_1' };
      },
    };
    await expect(new ExecutePayout(store, racing).execute(requestId)).rejects.toBeInstanceOf(
      ConcurrentUpdateError,
    );
    // Captured once, not twice.
    expect(store.state.accounts.get(accountId)).toMatchObject({ balance: 600, reserved: 0 });
  });

  it('fails permanently when the payout does not exist', async () => {
    await expect(
      new ExecutePayout(storeWith(payout), accepted).execute(requestId),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});

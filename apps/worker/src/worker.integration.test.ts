// Payout saga against real PostgreSQL (requires Docker). These tests run steps concurrently, so the
// locks and constraints do the work, not the test's ordering.
import { randomUUID } from 'node:crypto';
import { createPool, migrate, type Pool } from '@request-pipeline/database';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgPayoutStore } from './adapters/outbound/postgres/pg-payout-store.js';
import { ConcurrentUpdateError } from './application/errors.js';
import { ExecutePayout } from './application/execute-payout.js';
import type { PayoutOrder, PayoutOutcome, PayoutProvider } from './application/ports.js';
import { StartPayout } from './application/start-payout.js';

let postgres: StartedPostgreSqlContainer;
let pool: Pool;
let store: PgPayoutStore;

beforeAll(async () => {
  postgres = await new PostgreSqlContainer('postgres:18-alpine').start();
  await migrate(postgres.getConnectionUri());
  pool = createPool(postgres.getConnectionUri(), () => undefined, { max: 30 });
  store = new PgPayoutStore(pool);
  await pool.query("INSERT INTO clients (id, name, secret_hash) VALUES ('client-a', 'a', 'h')");
}, 180_000);

afterAll(async () => {
  await pool.end();
  await postgres.stop();
});

async function openAccount(balance: number): Promise<string> {
  const id = randomUUID();
  await pool.query(
    "INSERT INTO accounts (id, client_id, currency, balance) VALUES ($1, 'client-a', 'BRL', $2)",
    [id, balance],
  );
  return id;
}

async function submitPayout(
  accountId: string,
  amount: number,
  destination = 'pix:a',
): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `INSERT INTO requests (id, client_id, type, payload, callback_url, status)
     VALUES ($1, 'client-a', 'payout', $2, 'https://e.com/h', 'received')`,
    [id, JSON.stringify({ accountId, amount, currency: 'BRL', destination })],
  );
  return id;
}

async function account(id: string) {
  const { rows } = await pool.query<{ balance: string; reserved: string }>(
    'SELECT balance, reserved FROM accounts WHERE id = $1',
    [id],
  );
  return { balance: Number(rows[0]?.balance), reserved: Number(rows[0]?.reserved) };
}

async function request(id: string) {
  const { rows } = await pool.query<{ status: string; failure_reason: string | null }>(
    'SELECT status, failure_reason FROM requests WHERE id = $1',
    [id],
  );
  return rows[0];
}

const provider = (outcome: PayoutOutcome, before?: () => Promise<void>) => {
  const orders: PayoutOrder[] = [];
  const instance: PayoutProvider = {
    send: async (order) => {
      orders.push(order);
      await before?.();
      return outcome;
    },
  };
  return { instance, orders };
};

describe('payout saga with PostgreSQL', () => {
  it('never holds more than the balance under concurrent payouts (pessimistic lock)', async () => {
    const accountId = await openAccount(1000);
    const ids = await Promise.all(Array.from({ length: 20 }, () => submitPayout(accountId, 100)));

    const results = await Promise.all(
      ids.map((requestId) => new StartPayout(store).execute({ messageId: requestId, requestId })),
    );

    // Each step waited for the account lock, so each saw the balance the previous one left.
    expect(results.filter((r) => r.outcome === 'reserved')).toHaveLength(10);
    expect(results.filter((r) => r.outcome === 'failed')).toEqual(
      Array.from({ length: 10 }, () => ({ outcome: 'failed', reason: 'insufficient_funds' })),
    );
    expect(await account(accountId)).toEqual({ balance: 1000, reserved: 1000 });
  });

  it('processes a message delivered several times at once only once (inbox)', async () => {
    const accountId = await openAccount(1000);
    const requestId = await submitPayout(accountId, 300);

    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        new StartPayout(store).execute({ messageId: 'same-message', requestId }),
      ),
    );

    expect(results.filter((r) => r.outcome === 'reserved')).toHaveLength(1);
    expect(results.filter((r) => r.outcome === 'duplicate')).toHaveLength(4);
    expect(await account(accountId)).toEqual({ balance: 1000, reserved: 300 });
    const { rows } = await pool.query(
      "SELECT 1 FROM outbox_events WHERE aggregate_id = $1 AND type = 'payout.reserved.v1'",
      [requestId],
    );
    expect(rows).toHaveLength(1);
  });

  it('captures once when two deliveries settle the same payout (optimistic lock)', async () => {
    const accountId = await openAccount(1000);
    const requestId = await submitPayout(accountId, 250);
    await new StartPayout(store).execute({ messageId: randomUUID(), requestId });

    // Both deliveries read version 1 and call the provider before either writes.
    let arrived = 0;
    const bothCalled = async () => {
      arrived++;
      await expect.poll(() => arrived).toBe(2);
    };
    const { instance, orders } = provider({ accepted: true, reference: 'po_1' }, bothCalled);
    const results = await Promise.allSettled([
      new ExecutePayout(store, instance).execute(requestId),
      new ExecutePayout(store, instance).execute(requestId),
    ]);

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((r) => r.status === 'rejected');
    expect(rejected?.reason).toBeInstanceOf(ConcurrentUpdateError);
    // The provider was asked twice, with the same idempotency key, so it paid once.
    expect(orders.map((o) => o.idempotencyKey)).toEqual([requestId, requestId]);
    expect(await account(accountId)).toEqual({ balance: 750, reserved: 0 });
    expect(await request(requestId)).toEqual({ status: 'completed', failure_reason: null });

    // The retry of the losing delivery sees the payout settled and does nothing.
    expect(await new ExecutePayout(store, instance).execute(requestId)).toEqual({
      outcome: 'already-settled',
      state: 'completed',
    });
  });

  it('releases the hold when the provider rejects (compensation)', async () => {
    const accountId = await openAccount(1000);
    const requestId = await submitPayout(accountId, 400);
    await new StartPayout(store).execute({ messageId: randomUUID(), requestId });
    expect(await account(accountId)).toEqual({ balance: 1000, reserved: 400 });

    const { instance } = provider({ accepted: false, reason: 'destination_blocked' });
    await new ExecutePayout(store, instance).execute(requestId);

    expect(await account(accountId)).toEqual({ balance: 1000, reserved: 0 });
    expect(await request(requestId)).toEqual({
      status: 'failed',
      failure_reason: 'rejected_by_provider',
    });
  });

  it('lets the database refuse an overdraft even if the code were wrong', async () => {
    const accountId = await openAccount(100);
    await expect(store.inTransaction((tx) => tx.holdFunds(accountId, 101))).rejects.toThrow(
      /accounts_check|violates check constraint/,
    );
    expect(await account(accountId)).toEqual({ balance: 100, reserved: 0 });
  });
});

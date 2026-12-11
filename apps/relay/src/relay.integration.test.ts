// Relay against real PostgreSQL (requires Docker).
import { createPool, migrate, type Pool } from '@request-pipeline/database';
import type { CloudEvent, MessagePublisher } from '@request-pipeline/messaging';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgOutboxStore } from './adapters/outbound/postgres/pg-outbox-store.js';
import { RelayOutbox } from './application/relay-outbox.js';

let postgres: StartedPostgreSqlContainer;
let pool: Pool;

beforeAll(async () => {
  postgres = await new PostgreSqlContainer('postgres:18-alpine').start();
  await migrate(postgres.getConnectionUri());
  pool = createPool(postgres.getConnectionUri(), () => undefined);
}, 180_000);

afterAll(async () => {
  await pool.end();
  await postgres.stop();
});

async function insertEvents(count: number): Promise<void> {
  for (let i = 0; i < count; i++) {
    await pool.query(
      `INSERT INTO outbox_events (id, aggregate_id, type, payload)
       VALUES (gen_random_uuid(), gen_random_uuid(), 'request.received.v1', '{}')`,
    );
  }
}

describe('relay with PostgreSQL', () => {
  it('lets concurrent relays split the outbox without publishing any event twice', async () => {
    await insertEvents(40);
    const sent: string[] = [];
    const slowPublisher: MessagePublisher = {
      publish: async (events: readonly CloudEvent[]) => {
        await new Promise((resolve) => setTimeout(resolve, 20)); // hold the row locks a while
        sent.push(...events.map((e) => e.id));
      },
    };
    const relays = [1, 2, 3].map(() => new RelayOutbox(new PgOutboxStore(pool), slowPublisher, 5));

    let published = 1;
    while (published > 0) {
      published = (await Promise.all(relays.map((r) => r.relayBatch()))).reduce((a, b) => a + b);
    }

    expect(sent).toHaveLength(40);
    expect(new Set(sent).size).toBe(40);
    const { rows } = await pool.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM outbox_events WHERE published_at IS NULL',
    );
    expect(rows[0]?.n).toBe(0);
  });

  it('leaves events unpublished when publishing fails', async () => {
    await insertEvents(3);
    const failing: MessagePublisher = { publish: () => Promise.reject(new Error('broker down')) };
    await expect(
      new RelayOutbox(new PgOutboxStore(pool), failing, 10).relayBatch(),
    ).rejects.toThrow();
    const { rows } = await pool.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM outbox_events WHERE published_at IS NULL',
    );
    expect(rows[0]?.n).toBe(3);
  });
});

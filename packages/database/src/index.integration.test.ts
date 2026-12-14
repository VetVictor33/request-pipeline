import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPool, migrate, withTransaction, type Pool } from './index.js';

let postgres: StartedPostgreSqlContainer;

beforeAll(async () => {
  postgres = await new PostgreSqlContainer('postgres:18-alpine').start();
}, 180_000);

afterAll(async () => {
  await postgres.stop();
});

describe('createPool', () => {
  it('survives the database killing an idle connection', async () => {
    const errors: Error[] = [];
    const pool: Pool = createPool(postgres.getConnectionUri(), (error) => errors.push(error));
    const client = await pool.connect();
    const { rows } = await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
    client.release(); // now idle in the pool

    const admin = createPool(postgres.getConnectionUri(), () => undefined);
    await admin.query('SELECT pg_terminate_backend($1)', [rows[0]?.pid]);
    await expect.poll(() => errors.length).toBe(1);

    // The process is still alive and the pool opens a fresh connection.
    expect((await pool.query('SELECT 1 AS ok')).rows).toEqual([{ ok: 1 }]);
    await Promise.all([pool.end(), admin.end()]);
  });
});

describe('migrate and withTransaction', () => {
  it('applies migrations idempotently and rolls back failed work', async () => {
    await migrate(postgres.getConnectionUri());
    await migrate(postgres.getConnectionUri()); // second run is a no-op
    const pool = createPool(postgres.getConnectionUri(), () => undefined);

    await expect(
      withTransaction(pool, async (client) => {
        await client.query("INSERT INTO clients (id, name, secret_hash) VALUES ('c1', 'c', 'h')");
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect((await pool.query('SELECT count(*)::int AS n FROM clients')).rows).toEqual([{ n: 0 }]);
    await pool.end();
  });
});

describe('versioned migrations', () => {
  const tables = async (pool: Pool) =>
    (
      await pool.query<{ name: string }>(
        `SELECT table_name AS name FROM information_schema.tables
         WHERE table_schema = 'public' AND table_name <> 'pgmigrations' ORDER BY 1`,
      )
    ).rows.map((row) => row.name);

  /** A new, empty database in the shared container, so each test starts from version zero. */
  async function emptyDatabase(name: string): Promise<string> {
    const admin = createPool(postgres.getConnectionUri(), () => undefined);
    await admin.query(`CREATE DATABASE ${name}`);
    await admin.end();
    const url = new URL(postgres.getConnectionUri());
    url.pathname = `/${name}`;
    return url.toString();
  }

  it('reverts every migration and applies them again', async () => {
    const url = await emptyDatabase('round_trip');
    const pool = createPool(url, () => undefined);
    try {
      await migrate(url);
      expect(await tables(pool)).toContain('payouts');

      await migrate(url, { direction: 'down', count: Infinity });
      expect(await tables(pool)).toEqual([]);

      await migrate(url);
      expect(await tables(pool)).toContain('payouts');
    } finally {
      await pool.end();
    }
  });

  it('applies a new version on top of data written by the previous one', async () => {
    const url = await emptyDatabase('previous_version');
    const pool = createPool(url, () => undefined);
    try {
      await migrate(url, { count: 2 });
      // An event written by the previous release, before the `source` column existed.
      await pool.query(
        `INSERT INTO outbox_events (id, aggregate_id, type, payload)
         VALUES (gen_random_uuid(), gen_random_uuid(), 'request.received.v1', '{}')`,
      );

      await migrate(url);
      expect((await pool.query('SELECT source FROM outbox_events')).rows).toEqual([
        { source: 'request-pipeline/api' },
      ]);
    } finally {
      await pool.end();
    }
  });
});

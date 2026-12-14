import { fileURLToPath } from 'node:url';
import { runner } from 'node-pg-migrate';
import pg from 'pg';

export type { Pool, PoolClient } from 'pg';

export interface PoolOptions {
  /** Maximum number of open connections. */
  max?: number;
  /** How long to wait for a free connection before failing, in milliseconds. */
  connectionTimeoutMillis?: number;
}

/**
 * Creates a connection pool. `onIdleError` receives errors from idle connections (e.g. the database
 * restarted); the pool drops those connections and opens new ones on demand. Without a listener,
 * Node would treat the error as unhandled and crash the process.
 */
export function createPool(
  connectionString: string,
  onIdleError: (error: Error) => void,
  options: PoolOptions = {},
): pg.Pool {
  const pool = new pg.Pool({ connectionString, ...options });
  pool.on('error', onIdleError);
  return pool;
}

/** Thrown when no database connection can be obtained (pool exhausted or database down). */
export class DatabaseUnavailableError extends Error {
  constructor(options?: ErrorOptions) {
    super('Database unavailable', options);
    this.name = 'DatabaseUnavailableError';
  }
}

async function connect(pool: pg.Pool): Promise<pg.PoolClient> {
  try {
    return await pool.connect();
  } catch (error) {
    throw new DatabaseUnavailableError({ cause: error });
  }
}

/** Runs `work` on one pooled connection and always releases it. */
export async function withConnection<T>(
  pool: pg.Pool,
  work: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await connect(pool);
  try {
    return await work(client);
  } finally {
    client.release();
  }
}

/**
 * Runs `work` inside a transaction on one connection: commits if it resolves, rolls back if it throws.
 */
export async function withTransaction<T>(
  pool: pg.Pool,
  work: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await connect(pool);
  let brokenConnection: Error | undefined;
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      // The connection is unusable: destroy it instead of returning it to the pool.
      brokenConnection =
        rollbackError instanceof Error ? rollbackError : new Error(String(rollbackError));
    }
    throw error;
  } finally {
    client.release(brokenConnection);
  }
}

const migrationsDir = fileURLToPath(new URL('../migrations', import.meta.url));

export interface MigrateOptions {
  /** `up` applies pending migrations; `down` reverts applied ones, newest first. Default `up`. */
  direction?: 'up' | 'down';
  /** How many migrations to apply or revert. Default: every pending one for `up`, one for `down`. */
  count?: number;
}

/**
 * Runs migrations in version order (the number prefix of each file). Applied versions are recorded in
 * `pgmigrations`; a run fails if an applied file is missing or out of order.
 */
export async function migrate(databaseUrl: string, options: MigrateOptions = {}): Promise<void> {
  const { direction = 'up', count = direction === 'up' ? Infinity : 1 } = options;
  await runner({
    databaseUrl,
    dir: migrationsDir,
    direction,
    count,
    migrationsTable: 'pgmigrations',
    log: () => undefined,
  });
}

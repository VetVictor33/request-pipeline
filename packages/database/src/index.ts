import pg from 'pg';

export type { Pool, PoolClient } from 'pg';

export function createPool(connectionString: string): pg.Pool {
  return new pg.Pool({ connectionString });
}

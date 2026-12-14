import { withTransaction, type Pool, type PoolClient } from '@request-pipeline/database';
import type { OutboxBatch, OutboxStore, PendingEvent } from '../../../application/ports.js';

interface OutboxRow {
  id: string;
  type: string;
  source: string;
  payload: unknown;
  created_at: Date;
}

export class PgOutboxStore implements OutboxStore {
  constructor(private readonly pool: Pool) {}

  inTransaction<T>(work: (batch: OutboxBatch) => Promise<T>): Promise<T> {
    return withTransaction(this.pool, (client) => work(new PgOutboxBatch(client)));
  }
}

class PgOutboxBatch implements OutboxBatch {
  constructor(private readonly client: PoolClient) {}

  async claim(limit: number): Promise<readonly PendingEvent[]> {
    const result = await this.client.query<OutboxRow>(
      `SELECT id, type, source, payload, created_at FROM outbox_events
       WHERE published_at IS NULL
       ORDER BY created_at
       LIMIT $1
       FOR UPDATE SKIP LOCKED`,
      [limit],
    );
    return result.rows.map((row) => ({
      id: row.id,
      type: row.type,
      source: row.source,
      payload: row.payload,
      createdAt: row.created_at,
    }));
  }

  async markPublished(ids: readonly string[]): Promise<void> {
    await this.client.query(
      'UPDATE outbox_events SET published_at = now() WHERE id = ANY($1::uuid[])',
      [ids],
    );
  }
}

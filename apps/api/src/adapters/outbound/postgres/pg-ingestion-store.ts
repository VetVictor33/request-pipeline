import type { RequestReceivedEvent } from '@request-pipeline/domain';
import { withTransaction, type Pool, type PoolClient } from '@request-pipeline/database';
import type {
  IdempotencyRecord,
  IngestionStore,
  IngestionTransaction,
  NewRequest,
  StoredResponse,
} from '../../../application/ports.js';
import { translateErrors } from './errors.js';

export class PgIngestionStore implements IngestionStore {
  constructor(private readonly pool: Pool) {}

  inTransaction<T>(work: (tx: IngestionTransaction) => Promise<T>): Promise<T> {
    return translateErrors(() =>
      withTransaction(this.pool, (client) => work(new PgIngestionTransaction(client))),
    );
  }
}

interface IdempotencyRow {
  request_hash: string;
  response_body: StoredResponse;
}

class PgIngestionTransaction implements IngestionTransaction {
  constructor(private readonly client: PoolClient) {}

  async claimIdempotencyKey(
    clientId: string,
    key: string,
    requestHash: string,
    response: StoredResponse,
  ): Promise<IdempotencyRecord | undefined> {
    // If another transaction holds the same key, this INSERT waits for it to commit or roll back.
    const claimed = await this.client.query(
      `INSERT INTO idempotency_keys (client_id, key, request_hash, response_body)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (client_id, key) DO NOTHING`,
      [clientId, key, requestHash, JSON.stringify(response)],
    );
    if (claimed.rowCount === 1) {
      return undefined;
    }
    const existing = await this.client.query<IdempotencyRow>(
      `SELECT request_hash, response_body
       FROM idempotency_keys WHERE client_id = $1 AND key = $2`,
      [clientId, key],
    );
    const row = existing.rows[0];
    if (!row) {
      throw new Error(`Idempotency key conflict but no row found for client ${clientId}`);
    }
    return { requestHash: row.request_hash, response: row.response_body };
  }

  async insertRequest(request: NewRequest): Promise<void> {
    await this.client.query(
      `INSERT INTO requests (id, client_id, type, payload, callback_url, status)
       VALUES ($1, $2, $3, $4, $5, 'received')`,
      [
        request.id,
        request.clientId,
        request.type,
        JSON.stringify(request.payload),
        request.callbackUrl,
      ],
    );
  }

  async addOutboxEvent(event: RequestReceivedEvent): Promise<void> {
    await this.client.query(
      `INSERT INTO outbox_events (id, aggregate_id, type, payload) VALUES ($1, $2, $3, $4)`,
      [event.id, event.requestId, event.type, JSON.stringify({ requestId: event.requestId })],
    );
  }
}

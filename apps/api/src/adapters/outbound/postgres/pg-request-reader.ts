import { isFailureReason, isRequestStatus, type IngestedRequest } from '@request-pipeline/domain';
import { withConnection, type Pool } from '@request-pipeline/database';
import type { RequestReader } from '../../../application/ports.js';
import { translateErrors } from './errors.js';

interface RequestRow {
  id: string;
  client_id: string;
  type: string;
  payload: Record<string, unknown>;
  callback_url: string;
  status: string;
  failure_reason: string | null;
  created_at: Date;
  updated_at: Date;
}

export class PgRequestReader implements RequestReader {
  constructor(private readonly pool: Pool) {}

  findById(id: string, clientId: string): Promise<IngestedRequest | undefined> {
    return translateErrors(() =>
      withConnection(this.pool, async (client) => {
        const result = await client.query<RequestRow>(
          `SELECT id, client_id, type, payload, callback_url, status, failure_reason,
                  created_at, updated_at
           FROM requests WHERE id = $1 AND client_id = $2`,
          [id, clientId],
        );
        const row = result.rows[0];
        if (!row) {
          return undefined;
        }
        if (!isRequestStatus(row.status)) {
          throw new Error(`Unknown request status in database: ${row.status}`);
        }
        const failureReason = row.failure_reason ?? undefined;
        if (failureReason !== undefined && !isFailureReason(failureReason)) {
          throw new Error(`Unknown failure reason in database: ${failureReason}`);
        }
        return {
          id: row.id,
          clientId: row.client_id,
          type: row.type,
          payload: row.payload,
          callbackUrl: row.callback_url,
          status: row.status,
          ...(failureReason && { failureReason }),
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        };
      }),
    );
  }
}

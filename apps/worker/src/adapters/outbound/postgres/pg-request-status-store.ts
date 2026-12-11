import { withConnection, type Pool } from '@request-pipeline/database';
import type { RequestStatusStore } from '../../../application/ports.js';

export class PgRequestStatusStore implements RequestStatusStore {
  constructor(private readonly pool: Pool) {}

  markCompleted(requestId: string): Promise<boolean> {
    return withConnection(this.pool, async (client) => {
      // Keeps updated_at when already completed, so a duplicate delivery changes nothing.
      const result = await client.query(
        `UPDATE requests
         SET status = 'completed',
             updated_at = CASE WHEN status = 'completed' THEN updated_at ELSE now() END
         WHERE id = $1`,
        [requestId],
      );
      return result.rowCount === 1;
    });
  }
}

import { withConnection, type Pool } from '@request-pipeline/database';
import type { Client, ClientRepository } from '../../../application/ports.js';
import { translateErrors } from './errors.js';

interface ClientRow {
  id: string;
  name: string;
  secret_hash: string;
}

export class PgClientRepository implements ClientRepository {
  constructor(private readonly pool: Pool) {}

  findById(id: string): Promise<Client | undefined> {
    return translateErrors(() =>
      withConnection(this.pool, async (client) => {
        const result = await client.query<ClientRow>(
          'SELECT id, name, secret_hash FROM clients WHERE id = $1',
          [id],
        );
        const row = result.rows[0];
        return row && { id: row.id, name: row.name, secretHash: row.secret_hash };
      }),
    );
  }

  async insert(client: Client): Promise<void> {
    await translateErrors(() =>
      withConnection(this.pool, (connection) =>
        connection.query('INSERT INTO clients (id, name, secret_hash) VALUES ($1, $2, $3)', [
          client.id,
          client.name,
          client.secretHash,
        ]),
      ),
    );
  }
}

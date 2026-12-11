// Registers an API client and prints its credentials once.
// Usage: npm run client:create -w @request-pipeline/api -- "<client name>"
import { createPool } from '@request-pipeline/database';
import { z } from 'zod';
import { PgClientRepository } from '../adapters/outbound/postgres/pg-client-repository.js';
import { ScryptSecretHasher } from '../adapters/outbound/security/scrypt-secret-hasher.js';
import { RegisterClient } from '../application/register-client.js';

const name = z
  .string()
  .min(1)
  .parse(process.argv[2], { error: () => 'Usage: client:create <name>' });
const databaseUrl = z.url().parse(process.env['DATABASE_URL']);

const pool = createPool(databaseUrl, (error) => {
  console.error(error);
});
try {
  const credentials = await new RegisterClient(
    new PgClientRepository(pool),
    new ScryptSecretHasher(),
  ).execute(name);
  console.log(JSON.stringify(credentials, null, 2));
} finally {
  await pool.end();
}

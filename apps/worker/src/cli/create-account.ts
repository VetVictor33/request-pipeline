// Opens an account for a client with an initial balance and prints its id. Stands in for the
// deposits a real ledger would receive.
// Usage: npm run account:create -w @request-pipeline/worker -- <clientId> <currency> <balance>
import { randomUUIDv7 } from 'node:crypto';
import { createPool } from '@request-pipeline/database';
import { z } from 'zod';

const usage = 'Usage: account:create <clientId> <currency> <balance in minor units>';
const [clientId, currency, balance] = z
  .tuple([
    z.string().min(1),
    z.string().regex(/^[A-Z]{3}$/),
    z.coerce.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  ])
  .parse(process.argv.slice(2), { error: () => usage });
const databaseUrl = z.url().parse(process.env['DATABASE_URL']);

const pool = createPool(databaseUrl, (error) => {
  console.error(error);
});
try {
  const id = randomUUIDv7();
  await pool.query(
    'INSERT INTO accounts (id, client_id, currency, balance) VALUES ($1, $2, $3, $4)',
    [id, clientId, currency, balance],
  );
  console.log(JSON.stringify({ accountId: id, clientId, currency, balance }, null, 2));
} finally {
  await pool.end();
}

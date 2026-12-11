import { migrate } from '../index.js';

const databaseUrl = process.env['DATABASE_URL'];
if (!databaseUrl) {
  throw new Error('DATABASE_URL is not set');
}
await migrate(databaseUrl);
console.log('migrations applied');

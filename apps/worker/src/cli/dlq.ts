// Inspects and replays the worker's dead-letter queue.
// Usage:
//   npm run dlq -w @request-pipeline/worker -- list
//   npm run dlq -w @request-pipeline/worker -- replay --all
//   npm run dlq -w @request-pipeline/worker -- replay <messageId> [<messageId>...]
import {
  listDeadLetters,
  replayDeadLetters,
  WORKER_SUBSCRIPTION,
} from '@request-pipeline/messaging';
import { z } from 'zod';

const url = z.url().parse(process.env['RABBITMQ_URL']);
const [command, ...args] = process.argv.slice(2);
const { queue } = WORKER_SUBSCRIPTION;

if (command === 'list') {
  const letters = await listDeadLetters(url, queue);
  console.log(JSON.stringify(letters, null, 2));
  console.error(`${String(letters.length)} message(s) in ${queue}.dlq`);
} else if (command === 'replay' && args.length > 0) {
  const ids = args.includes('--all') ? undefined : new Set(args);
  const replayed = await replayDeadLetters(url, queue, ids);
  console.error(`replayed ${String(replayed)} message(s) to ${queue}`);
} else {
  console.error('Usage: dlq list | dlq replay --all | dlq replay <messageId>...');
  process.exitCode = 1;
}

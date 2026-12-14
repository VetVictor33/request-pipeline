// Inspects and replays the worker's dead-letter queues, one per saga step.
// Usage:
//   npm run dlq -w @request-pipeline/worker -- <queue> list
//   npm run dlq -w @request-pipeline/worker -- <queue> replay --all
//   npm run dlq -w @request-pipeline/worker -- <queue> replay <messageId> [<messageId>...]
// where <queue> is one of the worker queues, e.g. worker.request-received.
import {
  listDeadLetters,
  PAYOUT_RESERVED_SUBSCRIPTION,
  replayDeadLetters,
  REQUEST_RECEIVED_SUBSCRIPTION,
} from '@request-pipeline/messaging';
import { z } from 'zod';

const queues = [REQUEST_RECEIVED_SUBSCRIPTION.queue, PAYOUT_RESERVED_SUBSCRIPTION.queue];
const url = z.url().parse(process.env['RABBITMQ_URL']);
const [queue, command, ...args] = process.argv.slice(2);

if (queue === undefined || !queues.includes(queue)) {
  console.error(`Usage: dlq <queue> list | replay --all | replay <messageId>...`);
  console.error(`Queues: ${queues.join(', ')}`);
  process.exitCode = 1;
} else if (command === 'list') {
  const letters = await listDeadLetters(url, queue);
  console.log(JSON.stringify(letters, null, 2));
  console.error(`${String(letters.length)} message(s) in ${queue}.dlq`);
} else if (command === 'replay' && args.length > 0) {
  const ids = args.includes('--all') ? undefined : new Set(args);
  const replayed = await replayDeadLetters(url, queue, ids);
  console.error(`replayed ${String(replayed)} message(s) to ${queue}`);
} else {
  console.error('Usage: dlq <queue> list | replay --all | replay <messageId>...');
  process.exitCode = 1;
}

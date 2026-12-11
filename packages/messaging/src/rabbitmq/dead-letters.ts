import { connect, type ConfirmChannel, type GetMessage } from 'amqplib';
import { ERROR_HEADER, FAILED_AT_HEADER, RETRY_COUNT_HEADER, retryCount } from './headers.js';
import { deadLetterQueue } from './topology.js';

export interface DeadLetter {
  readonly messageId: string | undefined;
  readonly type: string | undefined;
  readonly retries: number;
  readonly error: string | undefined;
  readonly failedAt: string | undefined;
}

function describe(message: GetMessage): DeadLetter {
  const headers = message.properties.headers;
  const header = (name: string): string | undefined => {
    const value: unknown = headers?.[name];
    return typeof value === 'string' ? value : undefined;
  };
  return {
    messageId: message.properties.messageId as string | undefined,
    type: message.properties.type as string | undefined,
    retries: retryCount(headers),
    error: header(ERROR_HEADER),
    failedAt: header(FAILED_AT_HEADER),
  };
}

/**
 * Reads every message currently in the DLQ of `queue` once, calls `decide` for each, and settles the
 * channel. Messages `decide` keeps are returned to the DLQ.
 */
async function sweep(
  url: string,
  queue: string,
  decide: (channel: ConfirmChannel, message: GetMessage) => Promise<boolean>,
): Promise<void> {
  const connection = await connect(url);
  try {
    const channel = await connection.createConfirmChannel();
    const { messageCount } = await channel.checkQueue(deadLetterQueue(queue));
    const kept: GetMessage[] = [];
    for (let i = 0; i < messageCount; i++) {
      const message = await channel.get(deadLetterQueue(queue), { noAck: false });
      if (!message) break;
      if (await decide(channel, message)) channel.ack(message);
      else kept.push(message);
    }
    for (const message of kept) channel.nack(message, false, true);
    await channel.close();
  } finally {
    await connection.close();
  }
}

export async function listDeadLetters(url: string, queue: string): Promise<DeadLetter[]> {
  const letters: DeadLetter[] = [];
  await sweep(url, queue, (_channel, message) => {
    letters.push(describe(message));
    return Promise.resolve(false);
  });
  return letters;
}

/**
 * Sends dead letters back to the main queue with a fresh retry budget. Replays every message when
 * `messageIds` is undefined. Returns how many were replayed.
 */
export async function replayDeadLetters(
  url: string,
  queue: string,
  messageIds?: ReadonlySet<string>,
): Promise<number> {
  let replayed = 0;
  await sweep(url, queue, async (channel, message) => {
    const id = message.properties.messageId as string | undefined;
    if (messageIds && (id === undefined || !messageIds.has(id))) return false;
    const headers = { ...message.properties.headers };
    for (const name of [RETRY_COUNT_HEADER, ERROR_HEADER, FAILED_AT_HEADER, 'x-death']) {
      Reflect.deleteProperty(headers, name);
    }
    channel.sendToQueue(queue, message.content, {
      ...message.properties,
      headers,
      persistent: true,
    });
    await channel.waitForConfirms();
    replayed++;
    return true;
  });
  return replayed;
}

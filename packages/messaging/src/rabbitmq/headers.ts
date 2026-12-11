import type { MessagePropertyHeaders } from 'amqplib';

/** How many retries this message has already had. */
export const RETRY_COUNT_HEADER = 'x-retry-count';
/** Why the last attempt failed. */
export const ERROR_HEADER = 'x-error';
export const FAILED_AT_HEADER = 'x-failed-at';

export function retryCount(headers: MessagePropertyHeaders | undefined): number {
  const value: unknown = headers?.[RETRY_COUNT_HEADER];
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : 0;
}

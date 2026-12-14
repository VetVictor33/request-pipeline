import { PAYOUT_RESERVED, REQUEST_RECEIVED } from '@request-pipeline/domain';
import { z } from 'zod';

/**
 * Schema of the `data` of every event type, keyed by versioned type. Consumers validate against it;
 * a type missing here is unknown and goes to the dead-letter queue.
 */
export const eventDataSchemas = {
  [REQUEST_RECEIVED]: z.object({ requestId: z.uuid() }),
  [PAYOUT_RESERVED]: z.object({ requestId: z.uuid() }),
} as const;

export type KnownEventType = keyof typeof eventDataSchemas;

export type EventData<T extends KnownEventType> = z.infer<(typeof eventDataSchemas)[T]>;

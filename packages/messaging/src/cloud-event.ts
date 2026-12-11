import { z } from 'zod';

/** CloudEvents 1.0 envelope (https://cloudevents.io), JSON structured mode. */
export const cloudEventSchema = z.object({
  specversion: z.literal('1.0'),
  id: z.string().min(1),
  source: z.string().min(1),
  type: z.string().min(1),
  time: z.iso.datetime({ offset: true }),
  datacontenttype: z.literal('application/json'),
  data: z.unknown(),
});

export type CloudEvent<T = unknown> = Omit<z.infer<typeof cloudEventSchema>, 'data'> & {
  readonly data: T;
};

export const CLOUD_EVENT_CONTENT_TYPE = 'application/cloudevents+json';

export function encodeEvent(event: CloudEvent): Buffer {
  return Buffer.from(JSON.stringify(event));
}

/** Parses and validates an envelope. Throws if the bytes are not a valid CloudEvent. */
export function decodeEvent(content: Buffer): CloudEvent {
  return cloudEventSchema.parse(JSON.parse(content.toString('utf8')));
}

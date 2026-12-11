import { logLevelSchema, parseEnv } from '@request-pipeline/config';
import { z } from 'zod';

const envSchema = z.object({
  LOG_LEVEL: logLevelSchema,
  DATABASE_URL: z.url(),
  RABBITMQ_URL: z.url(),
  RELAY_BATCH_SIZE: z.coerce.number().int().positive().default(100),
  /** How long to wait when the outbox is empty before looking again. */
  RELAY_POLL_INTERVAL_MS: z.coerce.number().int().positive().default(200),
  RELAY_PUBLISH_TIMEOUT_MS: z.coerce.number().int().positive().default(5000),
});

export type Config = z.infer<typeof envSchema>;

export const loadConfig = (env?: Record<string, string | undefined>): Config =>
  parseEnv(envSchema, env);

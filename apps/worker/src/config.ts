import { logLevelSchema, parseEnv } from '@request-pipeline/config';
import { z } from 'zod';

const envSchema = z.object({
  LOG_LEVEL: logLevelSchema,
  DATABASE_URL: z.url(),
  RABBITMQ_URL: z.url(),
  PAYOUT_PROVIDER_URL: z.url(),
  /** After this, the call counts as failed and is retried (with the same idempotency key). */
  PAYOUT_PROVIDER_TIMEOUT_MS: z.coerce.number().int().positive().default(5000),
  /** Messages each consumer (one per saga step) handles at the same time. */
  WORKER_PREFETCH: z.coerce.number().int().positive().default(10),
  /** Comma-separated delays before each retry, e.g. "1000,5000,25000" (3 retries). */
  WORKER_RETRY_DELAYS_MS: z
    .string()
    .default('1000,5000,25000')
    .transform((value) => value.split(',').map(Number))
    .pipe(z.array(z.number().int().nonnegative())),
  WORKER_RETRY_JITTER: z.coerce.number().min(0).max(1).default(0.2),
});

export type Config = z.infer<typeof envSchema>;

export const loadConfig = (env?: Record<string, string | undefined>): Config =>
  parseEnv(envSchema, env);
